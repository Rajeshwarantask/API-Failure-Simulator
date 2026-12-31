# Testing a client's retry policy

Use Retry Lab when the client under test decides when to retry. Use Recovery when FaultLine should execute a fixed sequence against a configured simulation. Trials do not contact an upstream system. They accept POST requests from a test client and respond with synthetic JSON.

## Interactive run

1. Open Retry Lab and choose a preset or configure one to nine failures followed by HTTP 200. Supported failures are 429, 500, 502, 503 and 504.
2. Set an attempt limit, minimum interval and recovery deadline. An inconsistent plan can be useful for a negative test. Choose **Start trial**.
3. Copy the trial URL and key to the client. Put only the key in the X-Faultline-Trial header. Use a fresh trial per client. Every accepted request consumes a step, including manual sends from the dashboard.
4. Run the client. Wait for it to finish, including any scheduled retries, then choose **Finish & evaluate**. A trial closes automatically after 25 accepted requests or ten minutes. A closed trial rejects further requests with 410. Its report cannot observe requests sent after closure.
5. Export the JSON report. Importing that report preloads the plan for a fresh trial. Keys, request payloads and session details are excluded. The history view shows the latest 20 trials. Cleanup can remove a report 24 hours after expiry.

## CI and local runs

Use Node 24. Configure FAULTLINE_URL with your trusted FaultLine HTTPS origin without a path. Local HTTP is accepted on 127.0.0.1. Supply FAULTLINE_SESSION through a secret store as a short-lived Supabase access token valid throughout the test. Use a dedicated test account. Keep access tokens out of plans, command arguments and build logs.

From the repository root, run the sample or provide your own command after the separator.

```sh
node tooling/scripts/trial.mjs examples/retry/plan.json -- node examples/retry/client.mjs > report.json
node tooling/scripts/trial.mjs report.json -- node my-client-test.mjs > next-report.json
```

The runner starts a fresh trial, launches the command directly and finishes the trial when that command exits. The child receives FAULTLINE_TRIAL_URL and FAULTLINE_TRIAL_KEY. It inherits the caller's other environment variables except FAULTLINE_SESSION and FAULTLINE_URL. Only run trusted code and avoid exposing unrelated secrets. Child output goes to stderr. The runner writes the v1 report to stdout when finalization succeeds. A nonzero exit means a command failure, failed assertions or an infrastructure error. The command timeout is nine minutes. Run the client in the foreground and do not spawn detached workers.

## Interpreting a report

- Attempt 1 starts the deadline clock. The server measures the time between admissions under a database row lock. This includes network and queuing effects. It measures neither the client's internal sleep duration nor when the client processed a response.
- The first 200 must arrive by the deadline. Each subsequent request returns 200 and fails the stop-after-success assertion. The attempt budget includes the first request. Boundaries are inclusive.
- An accepted request has an X-Faultline-Attempt header. A planned 429 also includes Retry-After, rounded up to whole seconds from the minimum gap. A gateway or admission failure without the attempt header did not advance the sequence. Record transport errors separately in the client. A lost response can follow a committed attempt.
- Trial keys can consume steps for a single trial. The owner session is required to create, inspect or finish it. Only the key digest is stored. A lost key requires a new trial. Reports are private to the creator.
- The trial endpoint has no cross-origin browser preflight support. Use the same-origin workspace, a backend or a command-line client. Send synthetic requests without cookies, application credentials or personal data.
