# Check canvas editing on a local build

Use an isolated Doop instance with an empty data directory and its own loopback port. From a worktree
with dependencies installed, you can serve the production canvas with Node and PGlite.

```sh
repo_dir="$PWD"
canvas_run_dir="$(mktemp -d)"
node node_modules/vite/bin/vite.js build --outDir "$canvas_run_dir/dist"
(
  cd "$canvas_run_dir"
  env -i PATH="$PATH" HOST=127.0.0.1 PORT=54881 NODE_ENV=production \
    BETTER_AUTH_URL=http://127.0.0.1:54881 BETTER_AUTH_SECRET=disposable-canvas-editor-test-instance \
    REQUIRE_EMAIL_VERIFICATION=false node "$repo_dir/server/index.ts"
)
```

Choose an unused port and match it in both the server origin and the commands below. The script
creates new samples on each invocation. It uses the available local identity in personal builds or
creates the disposable account `canvas-editor@doop.test` with password `canvas-check-local-only`.

## Open the samples from the product

```sh
node scripts/bench/canvas-editor.mjs http://127.0.0.1:54881 --seed-only
```

Open the printed `/c/…` links in your isolated desktop session or browser. The ordinary sample has
two artboards of ten layers and the pressure sample has twenty artboards of one hundred layers.
Each has a nested Chinese text layer, a locked layer and two movable siblings. Close the
**Getting started** card if it covers the bottom of the pressure sample.

1. Fit the page with ⇧1. Pan with the wheel, Space-drag and the H tool. Over a corner of an artboard,
   zoom with ⌘/Ctrl + wheel and watch the point under the pointer.
2. On **验收画板 01**, click **交接清单** to select its group. ⌘/Ctrl-click the text to select it
   directly. Press ⇧2 or use **Zoom to selection** in the zoom menu to fit the text. A modifier-click
   over the locked layer should pass through it. A link under the pointer still opens normally.
3. In Layers, expand **待交接**, select **字号核对** and Shift-click **图标归档**. Drag the two onto the
   middle of **已交接**. If that row is at the edge of the Layers viewport, scroll it into view first.
   Undo and redo once. Verify both layers moved together, then reload to check the result.
4. Double-click **交接清单**, put the caret in the text and start a Chinese IME composition. Pause at
   the candidate list, use Esc to cancel, then compose and confirm a different Chinese phrase.
   Leave editing, undo, redo and reload. The saved text should contain the confirmed phrase.

## Record camera timings in Chromium

```sh
node scripts/bench/canvas-editor.mjs http://127.0.0.1:54881 /tmp/canvas-editor.json
```

Set `CHROME_PATH` for another Chromium executable. An optional existing directory in
`DOOP_CANVAS_CHECK_SCREENSHOTS` receives the overview and selection screenshots.

The script launches a fresh headless Chromium session at 1440 × 900 CSS pixels and opens the normal
editor route. CDP sends trusted browser inputs, with 96 wheel inputs for each pan and pointer zoom
sequence and 60 mouse moves for Space-drag. The probe compares the camera values before input and
after the first animation frame that applies a change. JSON includes the raw timings, the count
that reached the event listener, the count with observed feedback, and the animation-frame
intervals. An interval over 1.5 times the idle median is counted as long.

These measurements use the frame callback and DOM camera values as a proxy for visual feedback.
They cannot time physical display presentation. The IME check uses Chromium composition commands.
The operating system's candidate window and other machines are covered by the manual check.
