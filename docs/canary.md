# Replay a canary rollout

Open **Canary monitor** in [Release command](../index.html#canary) or the [portable exercise](../examples/command-center.html#canary). A replay compares a candidate build with a control group during the same minute. The recommendation is advisory. The monitor never deploys, rolls back or changes release evidence.

## Find the first stop

1. Select **Global Sign-in**, **Current** and **Regression**. The chart shows all 16 minutes of paired exercise data. The slider selects a minute. Click the chart, press **Step**, or choose **Start** and **Play** to advance from the beginning.
2. Choose **First stop**. At minute 10, 220 of 10,000 canary requests failed versus 17 of 10,000 controls. The difference of 2.03 percentage points exceeded the default threshold for a second consecutive minute. The canary has recorded 435 failures so far. Another 2,639 follow in the trace. The replay cannot tell how many a rollback would have prevented.
3. Move the **Excess threshold** to 3 percentage points and set **Confirm over** to three minutes. The first stop moves to minute 14, when the absolute rate reaches 6.08%. A stop remains in effect for the rest of the replay even if later rates recover.
4. Choose **Noisy samples**. Three buckets have only 80 canary requests, so the last minute calls for inspection. **Healthy** clears the telemetry checks. The independent owner review still holds Global Sign-in.
5. Expand **Inspect all one-minute samples** to see the counts and reasons behind each point. Selecting a minute moves the cursor there. **Save report** exports an unsigned summary of the full trace, including timestamps, thresholds, counts and the first stop. The report omits names, build identifiers and raw samples. Review the remaining details before sharing.

The synthetic ramp uses 2,000, 5,000 and then 10,000 canary requests per minute alongside 10,000 controls. These are sampled counts for a controlled exercise, independent of the portfolio’s conditional fault model, traffic rate and estimated exposure.

## Understand the guardrails

| Condition | Recommendation |
| --- | --- |
| A fatal event occurs, or cumulative canary failures reach the release limit | Stop immediately, even with few samples |
| At least 500 canary requests and at least 5% failed | Stop immediately, even if the control has too few samples |
| Canary rate exceeds control by at least the selected number of percentage points for the configured run of minutes | Stop on the confirming minute |
| An excess minute has yet to be confirmed | Pause and inspect |
| Fewer than 500 requests in either group | Pause and reset the run of excess minutes |
| At least 500 control requests and at least 5% failed | Pause and investigate the control if no stop has already occurred |
| A group has zero samples, or the newest bucket is over three minutes old | Withhold a clear signal. A gap affects all following minutes. Stale data affects the entire replay. |
| None of these conditions applies | Within the exercise guardrails. Check the independent release decision. |

The default comparison uses a one-percentage-point threshold for two consecutive minutes, with 500 or more requests in **each** group. Computations compare integer counts before rounding for display. This rule is a configurable exercise, with no statistical significance claim. The control and trial must represent comparable traffic. Shared dependencies can affect both groups.

The release limit comes from the existing evaluator. It is a reference ceiling for the sum of sampled canary failures across the trace. The monitor neither adds them to prior reliability measurements nor estimates the number of failures among unsampled requests.

## Load local telemetry

Use the full workspace for imports. Select the matching release and expand **Local trace format** to see the required identity. Operational releases start empty. Supply actual measurements and set `synthetic` to `false` for those releases. An exercise only accepts synthetic input. The following example matches the original synthetic Global Sign-in release. Its fixed timestamps will show a stale warning on later dates.

```json
{
  "kind": "aegis-canary",
  "version": 1,
  "service": "Global Sign-in",
  "build": "auth-241",
  "environment": "production",
  "mode": "shared",
  "rolloutPct": 5,
  "policyVersion": "1",
  "synthetic": true,
  "buckets": [
    {
      "end": "2026-12-24T07:59:00Z",
      "canaryRequests": 10000,
      "canaryFailures": 165,
      "controlRequests": 10000,
      "controlFailures": 23,
      "fatal": false
    },
    {
      "end": "2026-12-24T08:00:00Z",
      "canaryRequests": 10000,
      "canaryFailures": 220,
      "controlRequests": 10000,
      "controlFailures": 17,
      "fatal": false
    }
  ]
}
```

- Use UTF-8 JSON of at most 256,000 bytes. The parser rejects extra, missing or duplicate properties. All top-level identity fields must match the selected release exactly.
- Provide 1–120 one-minute buckets ordered by increasing end timestamp, including a timezone. Timestamps must be complete, consecutive and in the past or present.
- Each group has zero to one billion requests in a minute. Counts must be whole numbers. Failures cannot exceed requests. Record a gap with zero requests and zero failures for that group. Set `fatal` to a boolean for each minute.
- **Load trace** replaces the previous trace. An invalid upload clears the previous display. Changing service, build, environment, mode, rollout percentage, policy version or exercise type clears imported telemetry. Loading another portfolio or refreshing the page clears it too. Planning sessions exclude the trace.
