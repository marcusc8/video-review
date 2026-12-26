# video-review

An agent skill for reviewing UI changes on video.

Your coding agent records a short walkthrough of what it built. You watch it in your browser, press on the picture where
something is wrong, type what you think, and press **Send**. The agent gets each comment with a picture of the exact spot, fixes
it, answers in the thread, and records the next round.

![The player: a recording with two comments pinned to it, a timeline with chapters, and a comment's preview](docs/player.png)

Everything runs on your computer. Nothing is uploaded.

## Install

You need [Node](https://nodejs.org) 22 or later, on macOS or Linux.

```sh
git clone https://github.com/marcusc8/video-review ~/.claude/skills/video-review
cd ~/.claude/skills/video-review
npm install
npx playwright install chromium
```

That is the folder for [Claude Code](https://code.claude.com). For another agent that reads `SKILL.md` files, clone it into that
agent's skills folder instead.

To see it before you use it on your own work: `npm run demo`.

## Use

Ask your agent, in your own words:

> Record a walkthrough of the new checkout and let me comment on it.

It gives you an address to open. In the player:

| | |
|---|---|
| Press on the video | Comment on that spot, at that second. Paste a picture to attach it. |
| **Works** / **Doesn't work** | Your verdict on the chapter on screen |
| **Send** | Hands everything over. Until then you can still change or delete it. |
| Hover a blue mark on the timeline | Read that comment |
| Space | Play and pause. Hold it for 2× speed. |
| L / J | 10 seconds forward / back |
| F | Full screen |

## How it works

| Command | What it does |
|---|---|
| `record` | Runs a short Playwright script in a headless browser and measures the chapters while it films. The mouse is drawn in orange, with the name of what it is on and what it clicks |
| `add` | Puts the recording in a list, `hub.json`, by stage and round, and cuts a still for each chapter |
| `serve` | Shows the list on `127.0.0.1` and keeps your comments beside it, in `.video-review/` |
| `wait` | Prints what you sent, with a picture of each spot, for the agent to act on |
| `reply` | Puts the agent's answer in the comment's thread |

[SKILL.md](SKILL.md) is what the agent reads. [references/list-format.md](references/list-format.md) describes `hub.json`.

## Good to know

- A recording shows whatever was on the screen. Use test accounts and test data, and keep the review folder out of git.
- The videos have no sound.
- The page is for one person on the computer it runs on. It is not a way to share a video with a team.

## Tests

`npm test` runs the whole loop in a real browser: record, comment, send, hand over, reply, second round.

## License

[MIT](LICENSE)
