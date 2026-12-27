const previewKey = "family-table.preview.v1";
const tabs = { plan: "Meal Plan", ideas: "Meal Ideas" };
const headers = {
  plan: ["Date", "Meal", "For", "Meal name"],
  ideas: ["ID", "Meal name", "Action"],
};

export const slotKey = (date, meal, audience) => `${date}|${meal}|${audience}`;

function snapshot(planRows = [], ideaRows = []) {
  const plan = new Map();
  const ideas = { Adults: new Map(), Kids: new Map() };
  for (const [date, meal, audience, name] of planRows) {
    if (!date || !meal || !audience) continue;
    const key = slotKey(date, meal, audience);
    if (name) plan.set(key, name);
    else plan.delete(key);
  }
  for (const [id, name, action, audience] of ideaRows) {
    if (!id) continue;
    // Older entries were shared. Later edits override only the named list.
    for (const [group, list] of Object.entries(ideas)) {
      if (audience && audience !== group) continue;
      if (action === "Delete") list.delete(id);
      else if (name) list.set(id, name);
    }
  }
  return { plan, ideas };
}

function readPreview() {
  return JSON.parse(localStorage.getItem(previewKey) || '{"plan":[],"ideas":[]}');
}

export const previewStore = {
  async load() {
    const { plan, ideas } = readPreview();
    return snapshot(plan, ideas);
  },
  async append(tab, row) {
    const rows = readPreview();
    rows[tab].push(row);
    localStorage.setItem(previewKey, JSON.stringify(rows));
  },
};

function requestGoogleToken(clientId, prompt) {
  if (!globalThis.google?.accounts?.oauth2) {
    throw new Error("Google sign-in didn’t load. Open this site directly in Chrome, then reload and try again.");
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail("Google sign-in timed out. Close the Google window and try again."), 120_000);
    function fail(message) {
      clearTimeout(timer);
      reject(new Error(message));
    }

    try {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: "https://www.googleapis.com/auth/spreadsheets",
        callback: (response) => {
          if (response.access_token) {
            clearTimeout(timer);
            resolve({
              token: response.access_token,
              expires: Date.now() + (Number(response.expires_in) || 3600) * 1000,
            });
          } else if (response.error === "access_denied") {
            fail("Google Sheets access was not granted. Sign in with an account that can edit the Sheet and allow access.");
          } else {
            fail(response.error_description || response.error || "Google Sheets access was not granted.");
          }
        },
        error_callback: ({ type } = {}) => {
          if (type === "popup_failed_to_open") {
            fail("Google’s sign-in window was blocked. Open Family Table directly in Chrome and allow the pop-up for this site.");
          } else if (type === "popup_closed") {
            fail("Google sign-in closed before finishing. Tap Connect and complete sign-in in the Google window.");
          } else {
            fail("Google sign-in did not finish. Open Family Table directly in Chrome and try again.");
          }
        },
      });
      client.requestAccessToken({ prompt });
    } catch (error) {
      clearTimeout(timer);
      reject(error);
    }
  });
}

const sessionKey = "family-table.session";
export function clearSession() {
  sessionStorage.removeItem(sessionKey);
}

export function sheetsStore({ clientId, sheetId }) {
  const saved = JSON.parse(sessionStorage.getItem(sessionKey) || "null");
  let session = saved?.clientId === clientId && saved.sheetId === sheetId ? saved : null;
  const connected = () => Boolean(session && session.expires > Date.now() + 10000);
  async function authorize(chooseAccount = false) {
    if (!chooseAccount && connected()) return;
    session = await requestGoogleToken(clientId, chooseAccount ? "select_account" : "");
  }
  function remember() {
    sessionStorage.setItem(sessionKey, JSON.stringify({ clientId, sheetId, ...session }));
  }
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}`;
  async function request(path, body) {
    const options = { headers: { Authorization: `Bearer ${session.token}` } };
    if (body) {
      options.method = "POST";
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(base + path, options);
    if (response.status === 401) {
      session = null;
      clearSession();
      throw new Error("Google sign-in expired. Tap again to reconnect.");
    }
    if (response.status === 404) throw new Error("Sheet not found. Check the URL and confirm it is shared with this Google account.");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || "Google Sheets could not complete the request.");
    return result;
  }

  async function addMissingTabs() {
    const metadata = await request("?fields=sheets(properties(title))");
    const existing = new Set((metadata.sheets || []).map(({ properties }) => properties.title));
    const requests = Object.entries(tabs).filter(([, title]) => !existing.has(title)).flatMap(([tab, title]) => {
      // These explicit IDs let the header be written in the same atomic batch.
      const sheetId = tab === "plan" ? 681032471 : 681032472;
      return [
        { addSheet: { properties: { title, sheetId, gridProperties: { frozenRowCount: 1 } } } },
        { updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          rows: [{ values: (tab === "ideas" ? [...headers.ideas, "For"] : headers.plan)
            .map((stringValue) => ({ userEnteredValue: { stringValue } })) }],
          fields: "userEnteredValue",
        } },
      ];
    });
    if (!requests.length) return;
    try {
      await request(":batchUpdate", { requests });
    } catch (error) {
      const latest = await request("?fields=sheets(properties(title))");
      if (!Object.values(tabs).every((title) => latest.sheets?.some(({ properties }) => properties.title === title))) {
        throw error;
      }
    }
  }

  const ranges = Object.values(tabs).map((title) => `'${title}'!A:D`);
  return {
    connected,
    expiresIn: () => session ? session.expires - Date.now() - 10000 : 0,
    async connect(onSignIn) {
      await authorize(true);
      onSignIn();
      await addMissingTabs();
      return this.load();
    },
    async load(interactive = true) {
      if (interactive) await authorize();
      else if (!connected()) throw new Error("Tap Reconnect to sync.");
      const query = new URLSearchParams(ranges.map((range) => ["ranges", range]));
      const { valueRanges } = await request(`/values:batchGet?${query}`);
      const rows = Object.keys(tabs).map((tab, index) => {
        const values = valueRanges[index]?.values || [];
        if (!headers[tab].every((label, column) => values[0]?.[column] === label)) {
          throw new Error(`The “${tabs[tab]}” tab already exists with different headers. Connect a blank Sheet.`);
        }
        return values.slice(1);
      });
      remember();
      return snapshot(...rows);
    },
    async append(tab, row) {
      await authorize();
      const range = ranges[tab === "plan" ? 0 : 1];
      await request(`/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        values: [row],
      });
      remember();
    },
  };
}
