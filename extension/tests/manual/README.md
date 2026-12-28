# Check wallpaper downloads in headed Chromium

Run from the extension root with Playwright and its Chromium browser installed.

```sh
npm run test:native
```

Use the prompts in the terminal to drive the disposable browser profile.

1. Choose **Deny** in the first browser permission prompt.
2. On retry, grant Downloads permission. In the first **Save As** dialog, enter the absolute path printed in the terminal and save.
3. In the second **Save As** dialog, choose **Cancel**.

Wait for the terminal verdict. The command writes the observed permission, browser download, and saved-file results to `output/native-acceptance/wallpaper-download.json`. It exits with a failure status if a step times out or a check fails.

## Check cleanup at the permission prompt

Run `npm run test:native` twice. Check the JSON report after each run before the next run overwrites it.

1. Leave the first permission prompt open and press Ctrl+C in the terminal. Expect `result` to be `interrupted`.
2. Set `NATIVE_ACCEPTANCE_TIMEOUT_MS` to `5000` for the second run. Leave the first prompt open until the test times out. Expect `result` to be `failed` with a timeout error.

For both runs, check that Chromium closes and the command exits with a nonzero status.
Verify that the last stage is `deny-permission`, `finishedAt` is set, and `profileRemoved` is true.
Confirm that the disposable profile directory two levels above `stages[0].targetFile` no longer exists.
