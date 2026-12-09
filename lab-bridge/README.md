# Gini Lab Bridge

Connects the lab analyzers to Gini Scribe. It speaks ASTM E1381 (link layer) and E1394 (records)
to each analyzer, asks Scribe which tests a tube needs, and sends the results back. The plan is in
the repo-root `plan.md`; this package is Phase 2 (protocol library and simulator). The bridge
service that runs on the lab PC is Phase 3.

It has no npm dependencies.

```bash
cd lab-bridge
npm test
```

## Layout

| Path                  | What it does                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/astm/frame.js`   | Checksum; build, split (240 bytes, ETB/ETX) and read frames; frame numbers 1–7 then 0                  |
| `src/astm/records.js` | Delimiters from the H record; fields, components, repeats, escapes; message tree                       |
| `src/astm/link.js`    | E1381 state machine over any duplex stream: ENQ/ACK/NAK/EOT, 15 s timeouts, 6 retries, contention      |
| `src/drivers/`        | Driver registry. `cobas` serves the c 311 and e 411 ("cobas type" host format)                         |
| `src/host/session.js` | Host side: answers queries within a time limit, drops replies the analyzer cancelled, hands results on |
| `src/sim/`            | Simulated analyzer, an in-memory cable that can corrupt bytes or be unplugged, and a CLI               |
| `test/fixtures/`      | The Roche manuals' worked examples, used for byte-for-byte checks                                      |

## Driver contract

A driver is registered by name (`registerDriver(name, factory)`) and must provide:

- `describe(records)`: what the message is (`query`, `results`, `orders`, `calibration`, `other`)
- `parseQuery(records)`: the analyzer's inquiries, with the sample ID raw (for the reply) and
  trimmed (for lookup); `cancel` is set when the analyzer withdraws an inquiry
- `buildOrderReply(query, { tests, priority, sampleType })`: the reply records. It echoes
  sequence, rack and position exactly; `tests: []` means "no order"
- `parseResults(records, { isQualitative })`: samples with results (value, `<`/`>` comparator,
  unit, flag, rerun, operator, module, data alarms). The caller says which host codes are
  qualitative, because the wire format alone can't tell
- `isQc(sample)`

A new analyzer family (Sysmex, Bio-Rad) is one new driver file plus a `registerDriver` line;
nothing else changes.

## Simulator

Two terminals, no Scribe needed:

```bash
echo '{"G22737-S":[{"code":"10"},{"code":"30","dilution":"2"}]}' > orders.json
npm run sim -- host --listen 4001 --orders orders.json
npm run sim -- analyzer --model e411 --connect localhost:4001
e411> query G22737-S
e411> result G22737-S 10=2.61:uIU/mL 30=<0.05:ng/dL
e411> rerun G22737-S 10=2.58:uIU/mL
e411> qc PCCC1 10=1.26:uIU/mL
```

### Over a serial line

The analyzers use RS-232. To test serial code against the simulator without hardware, put a
virtual serial port in front of the TCP simulator:

- **Linux / macOS:** `socat -d -d pty,raw,echo=0,link=/tmp/cobas tcp:localhost:4001` makes
  `/tmp/cobas` a serial device that talks to a simulator listening on 4001.
- **Windows:** install com0com to create a COM port pair (e.g. COM8 ⇄ COM9), then run
  `com2tcp --baud 9600 \\.\COM9 localhost 4001`. The bridge opens COM8.

Roche default line settings: 9600 baud, 8 data bits, no parity, 1 stop bit.

## Scenarios covered by `test/scenarios.test.js`

1. Query → order → results (a 22-character padded sample ID is echoed exactly)
2. Unknown tube → "no order"; a misread barcode (`@40`) is never looked up
3. Scribe answers late → the analyzer cancels → no reply is sent after the cancel
   (3b: a lookup over the time limit is answered "no order" in time)
4. QC result is recognised as QC
5. Rerun arrives with status `C`
6. Contention: both sides send ENQ, the host yields, its message follows
7. Bad checksum: NAK, resend, stored once
8. Cable pulled mid-message: the send fails, nothing half-received is stored
