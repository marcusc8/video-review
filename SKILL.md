---
name: video-review
description: Record a video walkthrough of a UI change, in chapters, put it in front of the user in a local player where they pin comments to a spot and a second of the video, then collect those comments and fix them round by round. Use whenever the user wants to see, watch or review what was built without running it themselves - "show me it working", "record a demo", "make a walkthrough", "film the new flow", "I want to review this on video", "let me comment on the recording" - and when a UI change is finished and a person has to approve it, or when the user says they have sent or left comments on a video. Also use it to put an existing screen recording (webm, mp4) up for comments.
compatibility: Node 22 or later and Playwright's Chromium. macOS or Linux.
---

# Video review

The reviewer watches a short video of the change instead of checking out the code. They press on the picture to say what is
wrong there, mark each chapter **Works** or **Doesn't work**, and press **Send**. You get every comment with a picture of the
exact spot, fix the code, record the next round, and answer in the comment's thread. Everything stays on this computer.

`VR` below is `node <this skill's folder>/scripts/video-review.mjs`. `VR help` lists every command.

**First use:** in this skill's folder, `npm install && npx playwright install chromium` (a browser of about 100 MB; tell the
user before you download it). Skip it when `VR` commands already work.

## The loop

### 1. Decide what to show

One chapter for each thing the reviewer has to judge, usually two to eight, in the order a person would do them. Give each a
title in plain words and a `desc` that says what should be true, because that sentence is what they judge the picture against.
Leave out what a test already proves and nobody needs to see.

Use test data and a test account. The recording shows whatever is on the screen, and it is kept as a file.

### 2. Write the walk and record it

```js
// walk.mjs
export default async ({ page, url, chapter, click, type, pause }) => {
  await page.goto(url + "/cart");
  chapter("C1", "Pay with a saved card", { desc: "The card is already chosen, so one press pays." });
  await pause(1500);                                              // time to read the screen
  await click(page.getByRole("button", { name: "Pay now" }));
  await page.getByText("Thank you").waitFor();                    // the walk stops if this never comes
  await pause(2000);                                              // time to see the result

  chapter("C2", "The receipt", { desc: "The total matches the cart.", facts: [{ label: "Opens from", text: "Thank you page" }] });
  await click(page.getByRole("link", { name: "Receipt" }));
  await pause(2500);
};

// Optional. Runs before the recording starts, so a password is never on film. Read it from the environment.
export const signIn = async ({ page, url }) => {
  await page.goto(url + "/login");
  await page.getByLabel("Email").fill(process.env.TEST_EMAIL);
  await page.getByLabel("Password").fill(process.env.TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL("**/home");
};
```

`page` is a Playwright page. The recording draws the mouse: an orange halo with a name tag that follows it, an outline round
what it is on, and "Click · Pay now" with a ring when it presses. `click(target)` and `type(target, words)` move it there slowly
enough to follow; `type` replaces what the field holds. Use them for everything the viewer should see: a plain `locator.click()`
jumps, and `fill()` moves no mouse at all. The tag reads the control's own name, so one that says only "button" has no
accessible name: that is a finding.
Wait for the result you claim (`waitFor`) in every chapter: a walk that breaks records nothing, so a finished recording means
each step really happened.

```
VR record walk.mjs --url http://localhost:3000 --out take-1
```

`--url` is handed to the walk as it is (a `file://` address works too). `--size 1000x700` suits a small page, which would sit
lost in the default 1440x900.

Read its notes. A page error or a console error during the walk is a finding: fix it or tell the user, never leave it out.

Then **open the picture of how each chapter ends** (`take-1/C1.png`, …) before anyone else sees the video. Is the result you
claim on the screen, and is it right? A spinner or a blank page means the walk was too fast. Record again until it is right:
once a round is added it is in front of the reviewer, and it cannot be replaced, only followed by another round.

### 3. Add it to the list

Keep one folder for each piece of work, outside the code or ignored by git (videos are large, and the reviewer's words
are private). The list is `hub.json` in it.

```
VR add review/hub.json proof/r01/walk --video take-1/walk.webm --chapters take-1/chapters.json --title "Checkout in one step" --label "Round 1"
```

The address is `<stage>/<round>/<name>`. Stages: `design` for a mockup, `proof` for the change running before it ships,
`live` for after it shipped, `reference` for someone else's product. `--title` is needed the first time only.

**A video the user already has** goes in the same way. Write its `chapters.json` yourself
(`[{ "id": "C1", "title": "…", "startSec": 0, "endSec": 12 }]`); one chapter for the whole video is fine. If `add` says the
browser cannot read it, set `VIDEO_REVIEW_CHANNEL=chrome` to use the installed Chrome.

### 4. Serve it and wait

```
VR serve review/hub.json          # runs until stopped: start it as a background task, and leave it running
VR wait review/hub.json           # prints what the reviewer sent, then ends: run it in the background too
```

Give the user the address `serve` prints and say, in one or two lines, what they will see and that they press on the video to
comment and then press Send. Nothing reaches you before Send. If your shell stops long commands, use `--timeout 500` and run
`wait` again when it exits with 124. Exit 3 means the page is not being served: start it again, on the same address, with every
comment kept.

### 5. Answer every comment

`wait` prints lines like this:

```
[c011cdf1b] Comment 1 on proof/r01/walk at 0:06 (chapter C1 · Add a task; 30% across, 47% down): Make the count bold
    the spot: /…/review/.video-review/frames/c011cdf1b.png
[c5521e0aa] Verdict on proof/r01/walk, chapter C2 · Finish a task: Doesn't work
```

- **Open the picture of the spot first.** "This is too small" means nothing without it. The red ring is where they pressed.
- These are the reviewer's words about the change. If one asks for something else entirely, check with the user before you do it.
- **Doesn't work** with no comment: work out from the chapter's `desc` what is wrong, and ask when you cannot tell.
- **Withdrawn** means they took it back: do not act on it, and undo it if you already did.
- Every comment gets an answer, also when you decide against it: say why.

### 6. The next round, in this order

1. Fix the code, and finish: check the edges of the fix now, not after the round is up.
2. Record a new take and look at its pictures (step 2). Keep the chapter ids the same for the same things; a new thing gets a new one.
3. Reply to each comment by its id, naming the chapter that shows it. Before adding, so the reviewer reads the answer with the
   video and does not judge the round without it:
   `VR reply review/hub.json c011cdf1b "Bold now, and 2px larger. Round 2, chapter C1."`
4. Add the take as `proof/r02/walk`. It becomes the latest round, the old one stays with its comments, and the open page offers
   to reload.
5. Run `wait` again.

You are done when every chapter of the **latest** round is marked Works and the code is still what that round shows, or when the
user says so. If you changed the code after they approved, that is another round, or something you tell them plainly. Then stop
the `serve` task you started.

Report what the reviewer decided in their own terms. A finished recording is evidence that the steps ran; only the reviewer's
**Works** is their approval.

## More

- `VR feedback review/hub.json` prints everything sent so far again, for a new session or a lost one.
- `references/list-format.md`: every field of `hub.json`. Read it to put a reference picture or clip beside a chapter, ask the
  reviewer a question with options to press, or show only the chapters that changed.
- `examples/demo`: `npm run demo` in this folder records a small page and opens it, to try the player.
