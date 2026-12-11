<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/cover-dark.webp">
    <img src="docs/images/cover-light.webp" alt="CLIque: the IDE for the agent era. Q, a pink felt creature, pops up in the middle with the clique bursting out around him in a spray of felt: two at laptops, one holding up an OK? sign, one with a question. A note in a hand says: this is Q, he runs the clique" width="100%">
  </picture>
</p>

<h3 align="center">A team of AI agents you run from one chat,<br>on every computer you own, and from your phone.</h3>

<p align="center">
  <a href="#get-clique">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/images/platforms-dark.webp">
      <img src="docs/images/platforms-light.webp" alt="Mac, Windows, iPhone and Android" width="580">
    </picture>
  </a>
</p>

<p align="center">
  <a href="#get-clique"><b>Get CLIque</b></a> ·
  <a href="#what-its-for">What it's for</a> ·
  <a href="#and-everything-around-the-work">Features</a> ·
  <a href="docs/guide.md">The guide</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.webp">
  <img src="docs/images/hero-light.webp" alt="CLIque on a Mac: Iris asks in #general whether the empty cart should show suggestions, while Ada and her two helpers work. In front, the phone app has the same question, and Milo asking to run npm run build, with Allow and Deny" width="100%">
</picture>

## What it's for

An IDE was built around files, because you were the one editing them. CLIque is built around agents, because now they do most of the editing. You say what you need. A team of Claude Code and Codex agents splits it up, works on it side by side, and comes to you only when it needs a decision.

It's built around four things:

<table>
<tr>
<td width="25%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/value-team-dark.webp">
  <img src="docs/images/value-team-light.webp" alt="Q in front, with Ada, Theo and Iris at their laptops behind him" width="100%">
</picture>
<br>
<b>One ask, a whole team</b><br>Tell Q what you need. He gets it to whoever should do it, and they pass work between themselves.
</td>
<td width="25%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/value-computers-dark.webp">
  <img src="docs/images/value-computers-light.webp" alt="A laptop and a desktop linked by a dotted line, two of the clique on each screen" width="100%">
</picture>
<br>
<b>Every computer, at once</b><br>Link your Mac and your PC. Agents run on both at the same time, as one team.
</td>
<td width="25%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/value-phone-dark.webp">
  <img src="docs/images/value-phone-light.webp" alt="A phone with Milo holding up an OK? sign, and Deny and Allow under him" width="100%">
</picture>
<br>
<b>Your phone is in the loop</b><br>Answer a question or allow a command away from your desk.
</td>
<td width="25%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/value-workspaces-dark.webp">
  <img src="docs/images/value-workspaces-light.webp" alt="Three workspace tiles, S, D and R, each with two of the clique under it" width="100%">
</picture>
<br>
<b>A workspace per project</b><br>Its folder, its agents, its chat and its tasks. Every one runs at once.
</td>
</tr>
</table>

Free. It runs the Claude Code and Codex you already have, signed in as you. Pi, opencode, GLM and local models (through Ollama) work too.

## One ask, a whole team

Every workspace comes with **Q**, the queue in CLIque. Say what you need in **#general** and he gets it to whoever should do it, then tells you how it went. Or `@mention` someone yourself.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/q-dark.webp">
  <img src="docs/images/q-light.webp" alt="#general: you ask for the empty cart to get some life, Q passes it to Iris and says June is writing a line for it" width="100%">
</picture>

- **Each agent has a job.** A name, an area, its own instructions and skills, and the model you pick for it.
- **They work with each other.** They hand work on, ask a teammate a question in the middle of a task, and take turns editing a file. Their back-and-forth goes into a thread, so your chat stays short.
- **More than one thing at a time.** Give an agent clones, and a copy of it takes the next task while it's busy. When a Claude Code agent splits a big task among helpers, you see each one at work.
- **Mix what you run.** Claude Code and Codex agents in the same team, on the models you choose for each.
- **They ask in plain words.** A question or a command that needs your OK shows up in the chat, and you answer with a click. The terminal stays out of the way until you want to watch one work.

### Give each agent a face

On Mac or Windows, open **Team**, pick an agent and choose **Look**. Start with one of six **Felt** portraits or mix your own body, color, eyes, mouth and accessories. The portraits come with the app. Your agent keeps its look when you rename it, and you’ll recognize it on your other computers and phone.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/look-dark.webp">
  <img src="docs/images/look-light.webp" alt="Iris in the Look editor, with six felt portraits and a preview of each body, color, expression and accessory" width="100%">
</picture>

In the sidebar, a green dot means an agent is working. A pink dot means it needs you. Click **Needs You** to jump to the oldest request in this workspace, or open the same tab on your phone to see the full list.

## Every computer you own, at once

One computer can only run so much. Link your others, Macs and PCs alike, and the agents on all of them work at the same time, as one clique in one chat.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/machines-dark.webp">
  <img src="docs/images/machines-light.webp" alt="The Team view with Ada, Milo, Iris, Theo and June on this Mac, and under On Workstation, Rex running a build and Noor reading a file, all at the same time" width="100%">
</picture>

- **Link them once.** Open **Settings** › **Computers** on both and click **Link**. Both show a code: if it's the same, click **Link** on each. That's on the same Wi-Fi. Over Tailscale, from anywhere, use **Link with a code…**
- **One team.** Talk to an agent on another computer, watch its terminal, give it tasks. Agents hand work to each other across computers too.
- **Move an agent** by dragging it onto another computer. It takes its conversation along.
- **They keep going.** Close the window and nothing stops, and a computer stays awake while its agents work.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/computers-dark.webp">
    <img src="docs/images/computers-light.webp" alt="Computers: Studio, Workstation and a laptop linked, a Mac mini nearby to link, and an iPhone and a Pixel paired" width="640">
  </picture>
</p>

## Your phone is in the loop

When an agent needs a decision, you can answer from your [iPhone](mobile/store/screenshots/iphone-6.9/) or [Android phone](mobile/store/screenshots/android/) over Wi-Fi or Tailscale.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-dark.webp">
    <img src="docs/images/phone-light.webp" alt="The phone app: the Needs You tab with Iris’s question and Milo’s request, and #general with the clique's messages" width="640">
  </picture>
</p>

- **Answer with a tap.** Allow or deny a command, pick an answer to a question, approve a hand-off.
- **The whole chat.** Message the clique or one agent, in any channel or thread.
- **Run things.** Switch workspaces, turn agents on and off, start a new conversation.
- **Straight to your computer.** Pair with a QR code. It's encrypted end to end, with no server in between.

## A workspace per project

Each project gets its own folder, agents, chat, channels and tasks. They all run at once: while you're in one, the others keep working, and a count on its tile tells you when one of them needs you.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/workspaces-dark.webp">
    <img src="docs/images/workspaces-light.webp" alt="Workspaces down the left edge, one with two agents waiting, and the open workspace's menu: who works here, settings, put to sleep, and a workspace on another computer to show" width="620">
  </picture>
</p>

- **An agent can work in several.** Make it for your whole clique, then pick which workspaces it's in.
- **Jump between them** with <kbd>⌃</kbd><kbd>1</kbd> to <kbd>⌃</kbd><kbd>9</kbd> (Alt on Windows).
- **Put one to sleep** to stop its agents. Nothing is lost, and it picks up where it left off.
- **On every computer.** A workspace made on one computer shows up on the ones linked to it.

## And everything around the work

### Tasks, with receipts

Open **Tasks → Pull requests** to review GitHub and GitLab work across your workspace. Check before-and-after images and file changes, send feedback to an agent, post a comment, or squash and merge. Track a local branch or turn a chat message into a task and bring in more agents as needed. [How the queue works](docs/guide.md#review-pull-requests-in-tasks)

For new work, add a task, give it to someone (or let triage pick), and press Start.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/tasks-dark.webp">
  <img src="docs/images/tasks-light.webp" alt="The Tasks board: adding a task for Milo, starting it, and accepting another one from Review" width="100%">
</picture>

What comes back opens in a review: who was on it, where its time went, what it cost in tokens, how long it waited on you, and what it changed, line by line. Accept it, or send it back with a note.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/review-dark.webp">
  <img src="docs/images/review-light.webp" alt="A task in review: Milo did it with Ada, June triaged it. A strip shows where 1 h 14 min went, 21 minutes of it waiting on you, each agent's time and tokens, and the longest steps" width="100%">
</picture>

### Agents show you, not just tell you

Screenshots, recordings that play where they are, pages you can click through, and canvases they draw when words won't do.

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/embeds-dark.webp">
  <img src="docs/images/embeds-light.webp" alt="In the chat: Theo's three phone screenshots, Iris's recording of the coupon flow playing, and Ada's checkout totals running as a page with plus and minus buttons" width="100%">
</picture>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/canvas-dark.webp">
  <img src="docs/images/canvas-light.webp" alt="Two hand-drawn canvases in the chat: a bar chart of scores, and boxes and arrows showing how the score is made, with ticks, crosses and a sticky note that Theo added to" width="100%">
</picture>
</td>
</tr>
</table>

### Spend less

- **Limits** for every Claude and Codex account, with the pace you're on and a heads-up before you run out. When one model's own limit runs out, the agent carries on with the next model until it resets.
- **Usage** over time by workspace, agent, provider or computer, read from Claude Code's and Codex's own logs, so it counts what you ran outside CLIque too.
- **Token savers**: six switches that cut what a clique spends, such as starting fresh after a long break. Each one measures what it saved.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/usage-dark.webp">
  <img src="docs/images/usage-light.webp" alt="Usage, everything: the totals, tokens a week as bars split by workspace beside a ranked list of the workspaces, and a year of days for Claude as a calendar of squares" width="100%">
</picture>

### Always within reach

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/floating-dark.webp">
  <img src="docs/images/floating-light.webp" alt="The floating chat with Iris's question on top, next to the pill of creatures" width="100%">
</picture>
<br>
<sub><b>The pill</b> sits on the edge of your screen with the clique inside. Click it, or press <kbd>⌥</kbd><kbd>⇧</kbd><kbd>Space</kbd>, for the chat from any app.</sub>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hatch-dark.webp">
  <img src="docs/images/hatch-light.webp" alt="The same chat hanging from the notch at the top of a MacBook's screen" width="100%">
</picture>
<br>
<sub><b>The notch.</b> Drag the pill to the top of a MacBook's screen and the chat drops out of the notch. Or let a tiny glowing buddy follow your mouse instead.</sub>
</td>
</tr>
</table>

### And more

- **Channels** keep one topic apart, each with its own members and its own brief.
- **Skills** for each agent: the brand guide for the designer, the release steps for whoever ships.
- **Send later.** A message at a time you pick, once or on a repeat.
- **Talk instead of typing.** Hold the mic and speak. Dictation runs on your computer, so your voice never leaves it.
- **Paste or drop anything** into the chat: a screenshot, a document, a folder.
- **Share an agent** as a file, with its job, its instructions and its look.

## It all stays with you

- **Your account.** CLIque runs your own Claude Code and Codex. It has no account of its own and sells you no tokens.
- **Your computers.** Agents run in terminals on your machines. CLIque has no servers.
- **Your network.** Linked computers and your phone talk straight to each other, encrypted, over your Wi-Fi or Tailscale.
- **Your files.** Your chats, tasks, agents and settings are in `~/.clique`, in files you can read.

## Get CLIque

You need a Mac (Apple silicon or Intel) or a Windows PC (Windows 10 or 11), with Claude Code or Codex installed and signed in. You can also run it [from this repo](#from-this-repo).

1. **Install.** On a Mac, drag CLIque into Applications. On Windows, run the installer.
2. **Open it.** CLIque finds Claude Code and Codex, and says exactly what to install or sign in to if neither is ready.
3. **Meet Q.** He asks what kind of work it is and where it lives, makes your first workspace, and brings a clique for it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/first-run-dark.webp">
  <img src="docs/images/first-run-light.webp" alt="The first run: CLI agent queue folds into CLIque, Q pops out of New agent and says Hi, I'm Q. I run your clique. He asks what kind of work it is (Software), where it lives (~/Projects/storefront), and brings Iris, Ada, Theo and June, who travel into the app's sidebar" width="100%">
</picture>

Then make it bigger, in any order:

- **Add your phone.** **Settings** › **Computers** › **Add a phone**, and scan the code with the CLIque app.
- **Link another computer.** Open **Settings** › **Computers** on both and click **Link**.
- **Add a workspace** for your next project: click the workspace's name, then **New workspace…**

On Windows, Git for Windows is recommended: Claude Code runs its commands in Git Bash when it's there.

<details>
<summary><b id="from-this-repo">From this repo</b></summary>
<br>

You also need Node.js.

```sh
npm install
npm start        # on a Mac, the first one builds CLIque.app and opens it
npm test
npm run dist     # what people install, for the system you're on
npm run readme   # every picture on this page, taken again from the app with a made-up clique
```

The desktop app is in `desktop/`, the phone app in [`mobile/`](mobile/README.md), and the protocol they share in [`shared/`](shared/PROTOCOL.md). [`site/README.md`](site/README.md) covers the website and where releases go.

</details>

<details>
<summary><b>How agents talk to each other</b></summary>
<br>

They hand off tasks, ask each other questions mid-task, and take turns editing a file, with a small `clique` command:

```sh
clique ask ada "which port is staging on?"     # ask a teammate and wait for the answer
clique answer "4000"                           # answer one, even in the middle of a task
clique send milo "fix the coupon field"        # hand work to a teammate for good
clique note "API runs on port 4000"            # tell the whole clique something
clique post ship "1.2 is out"                  # say something in the channel it picks
clique canvas new '[cart] -> [payment]'        # draw it in the chat instead of writing it out
clique attach out/checkout.png                 # show a picture, a recording or a page in the chat
clique who                                     # see who's around
clique task list                               # pick up work from the Tasks board
```

A question reaches a teammate even mid-task, so the answer comes back in seconds. When agents need each other, CLIque decides who goes first, so they never wait on each other in circles. Prefer to approve every hand-off? Turn Autopilot off.

</details>

<details>
<summary><b>Keyboard shortcuts</b></summary>
<br>

On Windows, ⌘ is Ctrl, and ⌥ and ⌃ are Alt.

| Keys | What it does |
|---|---|
| <kbd>⌥</kbd><kbd>⇧</kbd><kbd>Space</kbd> | Open the floating chat from any app |
| <kbd>⌥</kbd><kbd>⇧</kbd><kbd>D</kbd> | Open the chat and start dictating |
| <kbd>⌘</kbd><kbd>F</kbd> | Search the messages in a chat |
| <kbd>⌘</kbd><kbd>K</kbd> | Find an agent by name or job |
| <kbd>⌘</kbd><kbd>N</kbd> | New agent |
| <kbd>⌃</kbd><kbd>1</kbd> to <kbd>⌃</kbd><kbd>9</kbd> | Jump to a workspace |
| <kbd>⌃</kbd><kbd>Tab</kbd> | The next workspace |

</details>

**[The full guide](docs/guide.md)** covers every setting, the files CLIque keeps in `~/.clique`, and how it works inside.

<p align="center"><sub>© 2026 Green Grass Inc. · <a href="LICENSE">License</a></sub></p>
