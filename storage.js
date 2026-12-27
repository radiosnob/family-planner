const previewKey = "family-table.preview.v1";
const tabs = { plan: "Meal Plan", ideas: "Meal Ideas" };
const headers = {
  plan: ["Date", "Meal", "For", "Meal name"],
  ideas: ["ID", "Meal name", "Action"],
};

export const slotKey = (date, meal, audience) => `${date}|${meal}|${audience}`;

function snapshot(planRows = [], ideaRows = []) {
  const plan = new Map();
  const ideas = new Map();
  for (const [date, meal, audience, name] of planRows) {
    if (!date || !meal || !audience) continue;
    const key = slotKey(date, meal, audience);
    if (name) plan.set(key, name);
    else plan.delete(key);
  }
  for (const [id, name, action] of ideaRows) {
    if (!id) continue;
    if (action === "Delete") ideas.delete(id);
    else if (name) ideas.set(id, name);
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

export async function connectSheets(clientId, sheetId) {
  if (!globalThis.google?.accounts?.oauth2) {
    throw new Error("Google sign-in is unavailable. Check your connection and try again.");
  }
  const token = await new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      callback: (response) => {
        if (response.access_token) resolve(response.access_token);
        else reject(new Error(response.error_description || "Google Sheets access was not granted."));
      },
      error_callback: () => reject(new Error("Google sign-in did not finish. Check that popups are allowed and try again.")),
    });
    client.requestAccessToken({ prompt: "" });
  });

  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}`;
  async function request(path, body) {
    const options = { headers: { Authorization: `Bearer ${token}` } };
    if (body) {
      options.method = "POST";
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await fetch(base + path, options);
    if (response.status === 401) throw new Error("Google sign-in expired. Reconnect in Google Sheets.");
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
          rows: [{ values: headers[tab].map((stringValue) => ({ userEnteredValue: { stringValue } })) }],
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

  await addMissingTabs();
  const ranges = Object.keys(tabs).map((tab) => `'${tabs[tab]}'!A:${tab === "plan" ? "D" : "C"}`);
  return {
    async load() {
      const query = new URLSearchParams(ranges.map((range) => ["ranges", range]));
      const { valueRanges } = await request(`/values:batchGet?${query}`);
      const rows = Object.keys(tabs).map((tab, index) => {
        const values = valueRanges[index]?.values || [];
        if (!headers[tab].every((label, column) => values[0]?.[column] === label)) {
          throw new Error(`The “${tabs[tab]}” tab already exists with different headers. Connect a blank Sheet.`);
        }
        return values.slice(1);
      });
      return snapshot(...rows);
    },
    async append(tab, row) {
      const range = ranges[tab === "plan" ? 0 : 1];
      await request(`/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        values: [row],
      });
    },
  };
}
