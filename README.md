# Practice

Record short videos of your violin practice, add a note to each, and send them to your teacher in one link. The teacher watches them, comments in writing, by voice or on video, and sends all the feedback in one go, without an account.

Live at <https://mco.dev/practice/>. It's a prototype.

## How it works

Static HTML, CSS and JavaScript modules, with no build step and no server of its own. Everything is kept in the player's own Google Drive.

- `app.js`: the pages: the start page, one session, recording, and what the teacher sees.
- `recorder.js`: the camera and microphone. It turns off the browser's sound clean-up, which is made for speech and spoils a violin.
- `comment.js`: the window where the teacher writes or records a comment.
- `feedback.js`: keeps the teacher's comments in the teacher's own browser, before and after they're sent.
- `drive.js`: everything that talks to Google. Its first lines show how the files are laid out.
- `languages/`: all the text, in English, French, Spanish and German. `i18n.js` puts it on the page. After changing any, run `node build/check-i18n.mjs`.
- `sw.js`: a network-first service worker, so the app installs and opens offline.

### Sharing and feedback

Ending a session lets anyone with its link read its Drive folder. The teacher's page reads it straight from Google with the API key in `config.js`.

The teacher's comments stay in the teacher's browser until **Send feedback**, which sends them as one file: they all arrive, or none do.

Google doesn't let somebody without an account add a file to a folder, but it does accept an upload that the owner announced earlier, from anyone who has its address. So ending a session announces 10 empty uploads and lists their addresses in the description of `Comment box.json`, in the shared folder. Each time a teacher sends feedback, it uses one. This means:

- **Anyone with the link can send feedback**, as well as watch.
- Google keeps the addresses open for a week. After that, the player can press "Keep comments open for a week from now" on the session's page, which also makes room for another 10.

### What Google blocks without a sign-in

Reading a list or a description with an API key works. Downloading a file's contents (`alt=media`) with only a key often doesn't: Google answers with a "Sorry..." page meant for robots. It has no CORS header, so in the browser it looks like a lost connection. The other download addresses (`drive.usercontent.google.com`, `files.download`) are refused as well when a web page asks. So:

- Everything the teacher's page needs, apart from the videos, is in a name or a description.
- The teacher's page tries to play a video directly, and switches to Google Drive's embedded player when that's refused.
- The player signs in to see feedback. Without a sign-in, Practice can only tell that there is some.

## Setting up the Google project

Do this once. The app used to be called Encore, so its Google project, client ID and API key still are. Until then Practice opens, but says that its connection to Google isn't set up yet. Each link opens the right page of the Google Cloud console. **On every page, check that the project menu at the top left says Encore**, because the console opens whichever project you used last.

### Part 1: get it working for you

1. **Create the project.** Open [New project](https://console.cloud.google.com/projectcreate), name it `Encore` and click **Create**. Practice doesn't need billing. If the form insists on a billing account, choose one, then remove it in [Billing projects](https://console.cloud.google.com/billing/projects) with **⋮ → Disable billing**.
2. **Turn on the Drive API.** Open the [Google Drive API page](https://console.cloud.google.com/apis/library/drive.googleapis.com) and click **Enable**.
3. **Describe the app to Google.**
   1. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) and click **Get started**. App name: `Practice`. Support email: yours. Audience: **External**. Contact: your email. Agree to the policy and click **Create**.
   2. Open [Audience](https://console.cloud.google.com/auth/audience). Under **Test users**, add the Google address of everyone who will record. Teachers don't need to be added.
   3. Open [Data Access](https://console.cloud.google.com/auth/scopes), click **Add or remove scopes**, and add this one and no others. Click **Update**, then **Save**.

      ```
      https://www.googleapis.com/auth/drive.file
      ```

4. **Create the client ID.** Open [Clients](https://console.cloud.google.com/auth/clients) and click **Create client**. Type: **Web application**. Name: `Encore`. Under **Authorized JavaScript origins** add these two, with no slash at the end, and leave the redirect URIs empty.

   ```
   https://mco.dev
   http://localhost:4174
   ```

   Click **Create**, and paste the client ID into `clientId` in `config.js`. Ignore the client secret, and never put it in this repo.
5. **Create the API key.** Open [Credentials](https://console.cloud.google.com/apis/credentials) and choose **Create credentials → API key**. Name it `Encore`. Under the API restrictions, tick **Google Drive API** only. Under the application restrictions, choose **Websites** and add these two. Unlike the origins above, they end in `/*`.

   ```
   https://mco.dev/*
   http://localhost:4174/*
   ```

   Click **Create**, and paste the key into `apiKey` in `config.js`.

The client ID and API key aren't secrets: every visitor's browser sees them, and the restrictions limit where they work. Changes can take a few minutes to reach Google's servers. Push `config.js` and test it on mco.dev, signed in as one of the test users.

### Part 2: open it to everyone

1. Open [Branding](https://console.cloud.google.com/auth/branding) and fill in the home page (`https://mco.dev/practice/`), the privacy policy (`https://mco.dev/privacy/#practice`) and the authorized domain (`mco.dev`).
2. Open [Audience](https://console.cloud.google.com/auth/audience) and click **Publish app**. Until you do, only your test users can record.
3. Back in Branding, click **Verify branding**, so that Google's sign-in window shows the app's name.

## The old name

This app was called Encore until December 30, 2026. `mco.dev/encore/` leads to the new address, so links sent before then still work. The tags on files in Drive, the saved settings and the browser's store of comments still say `encore`, so that nothing recorded or written before is lost. A folder called “Encore” in someone's Drive keeps its name, and new sessions still go into it.

## Running locally

Serve the folder above this one on port 4174, then open <http://localhost:4174/practice/>. Browsers only allow the camera on `localhost` and on https.

```bash
python3 -m http.server 4174 --directory ..
```

`npm test` runs the tests, which use a pretend camera and a pretend Google Drive.

The icons are rendered from `icons/icon.svg` and `build/icons/full-bleed.svg` with `bash build/icons/render.sh`, and the link preview with `bash build/og/render.sh`.

## License

Code by Marc Cohen is licensed under the [Apache License 2.0](LICENSE). If you
redistribute it or build on it, keep the [NOTICE](NOTICE) file with your copy, as the
license requires. I'd also appreciate a credit in your README and on any website or app
you make from it, such as: *Based on [Practice](https://github.com/mco-gh/practice) by Marc Cohen.*

© 2026 Marc Cohen
