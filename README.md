# Talk it through

**An experiment in more human AI, by Tuna Studio.**

Lodging a storm claim on your phone usually means eight screens of questions, then an empty 3,000-character box, while you stand in a wet room with a bucket in your other hand. *Talk it through* turns the claim into a conversation. You walk around and talk, and the form fills itself in from your own words.

It comes from a real claim. During a storm, while gathering evidence of damage to my own home, I was asked to type out what had gone wrong on my phone. What I wanted was to stay in the room, say what I could see, be prompted for anything missing like the date and time, and have the report written for me. A sample size of one isn't research, but being in that moment was an insight I couldn't ignore.

It's a working demo, not a mock-up. It really listens (through your browser's speech recognition), really works out the claim details, and shows you exactly which of your words each detail came from.

## What it shows

- **It asks if you're okay first.** The first question is "is everyone safe?". If you mention water near a light, it stops to tell you to switch that circuit off.
- **You tell it your way.** Out of order, half-finished. It picks out the date ("Friday night, the twentieth"), the cause, the rooms, what's damaged and how badly, and what you've already done (like putting a bucket down).
- **It only asks what it didn't hear,** and never asks the same thing twice.
- **It notices how you're feeling.** If you say it's been a nightmare, it slows down before asking anything else.
- **It shows its working.** The "Thinking out loud" panel and the transcript highlight the exact words behind every detail.
- **It takes corrections.** Say "actually, it was Thursday" and the date changes.
- **Nothing is sent without your yes,** and in this demo nothing ever leaves the browser.

## Try it

Open `experiment/talk-it-through/index.html` in Chrome, Edge or Safari. Then either:

- tap **Start talking** and allow the microphone,
- tap **Prefer to type?**, or
- press **Play the sample walk-through** to watch a full claim run by itself. This is the easiest way to present it to a room.

Switch on **Read the questions aloud** if you want the assistant to speak.

## Put it on the website

The whole demo is the folder `experiment/talk-it-through/`. It's four plain files with no build step, no server and no API keys:

| File | What it does |
| --- | --- |
| `index.html` | The page: intro, live demo, today's flow, principles, how it works |
| `styles.css` | All the styling |
| `understand.js` | The "brain": turns speech into claim details and decides what to ask next |
| `app.js` | The phone screens, microphone, sample player and side panel |

To publish it at `tuna.studio/experiment/talk-it-through`, copy that folder into the `experiment` section of the website and upload it as is. Any static host works (GitHub Pages, Netlify, Vercel, Squarespace file hosting and so on). The microphone only works over `https://`, which every one of those hosts uses.

To host it straight from this repository with **GitHub Pages**: on GitHub go to *Settings → Pages*, choose *Deploy from a branch*, pick the branch and the `/ (root)` folder, then save. The root `index.html` forwards visitors to the demo.

## Check it still works

```bash
npm test
```

This runs the tests for the understanding engine: dates, the full sample claim, kindness and safety order, never asking twice, corrections, and checking that every highlighted quote really appears in the transcript.

## Privacy

Nothing is saved and nothing is sent to Tuna Studio. When you use your voice, your browser's own speech service turns audio into text (Chrome uses Google's servers and Safari uses Apple's). Typing or watching the sample keeps everything on the device.

## Disclaimer

A speculative concept by Tuna Studio. Not affiliated with or endorsed by any insurer. No claim is lodged.
