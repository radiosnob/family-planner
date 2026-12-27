# Family Table

A phone-first, seven-day meal board for adults’ and kids’ lunches and dinners. Search or type a meal in the same box, or copy the adults’ meal into the kids’ slot. For a new name, check the box to keep it as an idea or leave it unchecked for a one-off plan. **Meal ideas** has separate Adults and Kids lists. Existing shared ideas appear in both; you can rename or remove them independently. Plans keep their original names when you change a preset.

## Try it locally

From this directory, serve the files:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [localhost:8000](http://localhost:8000). Preview mode saves on this browser only. Preview meals do not transfer to Google Sheets.

## Use it on your phones

1. Put the HTML, CSS and JavaScript files on a static HTTPS host. For GitHub Pages, push the files to a repository, then go to **Settings → Pages**, choose **Deploy from a branch**, and select `main` and `/ (root)`. There is no build step or app server. For a project site at `https://USERNAME.github.io/family-planner/`, the origin for Google sign-in is `https://USERNAME.github.io` (without the page path).
2. Create a blank [Google Sheet](https://sheets.new). Keep **General access** set to **Restricted**. If sharing, invite your wife’s Google account as an **Editor**.
3. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Sheets API**. In **Google Auth Platform**, complete the branding setup. For personal Google accounts, choose **External** and add the accounts that will use the planner as test users while the OAuth app is in **Testing**.
4. In **Google Auth Platform → Clients**, create a **Web application** OAuth client. Add the hosted origin to **Authorized JavaScript origins**. Add `http://localhost:8000` as well if you want to test the live Sheet on your Mac. Redirect URIs are not needed.
5. On each phone, open the site, tap **Google Sheets**, paste the client ID and Sheet URL, then tap **Connect** and choose the Google account that has access. For a publicly hosted copy, enter the Sheet URL on each phone rather than putting it in the source files.

Once connected on one device, you can also open **Google Sheets → Copy setup link** and send that link privately to your phone. Open it directly in Chrome or your regular browser and tap **Connect**. The link fills in the client ID and Sheet ID; Google still checks whether the account you choose has access.

Use the **client ID** only; do not put a client secret or access token in the files. The hosted page may be public, but Google checks access to the private Sheet. The app asks for Google’s Sheets read/write permission and sends requests only to the Sheet you choose. The browser tab reuses the short-lived Google token across reloads until it expires. The last synced meals stay in this browser so you can read them even after the tab closes. Tap **Reconnect** to fetch changes, or save an edit to reconnect. Use **Google Sheets → Connect** to explicitly choose an account. **Use preview** clears the cached plan and this tab’s token.

The first connection creates **Meal Plan** and **Meal Ideas** tabs. Column D in **Meal Ideas** identifies Adults or Kids; a blank value means both. The app appends changes so edits to different slots don’t overwrite one another. The latest entry for a slot wins, and clearing a slot or deleting a preset in the app leaves its history in the Sheet. Use **Refresh** to see edits from another phone.
