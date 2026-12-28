# Recording plan

Total: about 1 minute 30 seconds, with the full speech from [SPEECH.md](SPEECH.md).

The start times below come from the word count, at 150 words per minute. Practise once and move them to fit your voice.

## Before recording

1. Start Docker Desktop. Close other heavy programs.
2. Start the project, and wait until the log says `shop is ready`:

   ```bash
   docker compose up --build
   ```

3. Check that everything works. It should end with `All checks passed.`:

   ```bash
   docker compose run --rm demo
   ```

4. Open http://localhost:3009 in a window of 1920×1080. Press `F11` for full screen (on macOS: `Ctrl+Cmd+F`). Browser zoom 100%.
5. Choose light or dark with the button at the top right.
6. Click **Clear demo data**.
7. Click **New payment that fails**. Wait until the order says "not paid". The attack at the end needs this order.
8. Check that **Shop is up** is green.
9. Turn off notifications. Do one test recording, and listen to the sound.

Optional: a second window with the logs, in large text:

```bash
docker compose logs -f provider shop
```

## The recording

| Time | Click or show | Speech |
|---|---|---|
| 0:00 | The dashboard. Do not click yet | "You pay online. The money leaves your account…" |
| 0:11 | Stay on the dashboard, or show the diagram in the README | "The answer is webhooks. Think of a food counter…" |
| 0:25 | Click **New payment**. After about 3 s the order says PAID and the timeline shows 200 | "I built a fake payment provider and a small shop…" |
| 0:33 | Click **Shop is down**, then **New payment** | "Now I turn the shop off and make a payment. The call fails…" |
| 0:39 | Point at the red boxes and at "Next try… in … s" | "The provider waits, and tries again. Each wait gets longer." |
| 0:43 | After the 2nd red box, click **Shop is up**. The next try gets 200 | "I turn the shop on, and the next try works. The order is paid." |
| 0:47 | Click **Shop is slow**, then **New payment**. The order is paid, but the timeline shows "timeout, no reply" after about 5 s | "Now the shop is slow. It saves the event, but it answers too late…" |
| 0:53 | After the timeout, click **Shop is up**. The next try gets 200 | "So the provider sends it again. The shop has seen this event ID…" |
| 0:59 | Click **Send duplicate ×3**. Point at "marked paid 1×" and "once per order" | "I can send three more copies. Still paid only once." |
| 1:04 | Click **Send tampered event**. Point at the 401 and at "Fake events rejected 1" | "Last one. An attacker changes a failed payment…" |
| 1:13 | Show the five numbers at the top | "With many servers, the idea stays the same…" |
| 1:25 | Stay on the numbers: Orders paid = Payments booked | "What I learned: don't try to stop duplicates. Make them harmless." |

The page is faster or slower than your voice sometimes, because the retry wait has a random part. Speak calmly, and cut the waiting time in the edit.

**For the 30-second version:** show 0:33 to 0:47, then **Send duplicate ×3**, then **Send tampered event**.

**Extra scene, not in the speech:** click **Shop is down**, then **New payment**, and wait. After 5 tries (about 15 to 35 seconds) the event is in the dead letter list. Click **Shop is up**, then **Replay**.

## If something goes wrong

| Problem | What to do |
|---|---|
| "Create a failing payment first" | Click **New payment that fails**, wait until it says "not paid", then click **Send tampered event** again |
| "Create a successful payment first" | Click **New payment**, wait for PAID, then click **Send duplicate ×3** again |
| A third red box appears before you click **Shop is up** | No problem. Click it now. The next wait is 4 to 8 s |
| The event went to the dead letter list | Click **Shop is up**, then **Replay** |
| "Send tampered event" says "nothing (no connection)" | The shop is still down. Click **Shop is up** and try again |
| The page is full of old orders | Click **Clear demo data**, then repeat steps 7 and 8 |
| The page says "connection to the services lost" | Look at `docker compose ps`. Then run `docker compose up` again |
| "port is already allocated" | Copy `.env.example` to `.env`, change `DASHBOARD_PORT`, and start again |
| "Cannot connect to the Docker daemon" | Docker Desktop is not running. Start it and wait a little |
| Something is strange and nothing helps | Start from zero: `docker compose down -v`, then `docker compose up --build` |
