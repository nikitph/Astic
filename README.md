# CITL PoC

Compiler-in-the-loop TypeScript code generation proof of concept.

The CLI plans a small TypeScript project, generates files, validates them with the TypeScript compiler API in memory, revises files with compiler diagnostics, then writes only the validated project to disk.

## Run

```bash
npm install
npm run citl -- --verbose --output ./output
```

By default the CLI uses the deterministic `mock` provider, which intentionally emits one type error in `src/routes.ts` on the first pass. The compiler feedback loop revises that file and renders a clean project.

To use DeepSeek-compatible raw HTTP calls:

```bash
DEEPSEEK_API_KEY=... npm run citl -- --provider deepseek "Generate a REST API with Express..."
```

Optional environment variables:

- `DEEPSEEK_BASE_URL`, default `https://api.deepseek.com/chat/completions`
- `DEEPSEEK_MODEL`, default `deepseek-chat`

## Validate

```bash
npm run build
npm test
./node_modules/.bin/tsc --noEmit -p output/user-api/tsconfig.json
```

## Experiments

Compare one-shot generation, a Cline-style reactive loop, batch-CITL, and filewise-CITL with the same DeepSeek model:

```bash
DEEPSEEK_API_KEY=... npm run experiment
```

For a faster smoke run:

```bash
DEEPSEEK_API_KEY=... npm run experiment -- --prompt express-user-api
```

Each run writes `experiments/<timestamp>/results.json` with internal compiler diagnostics, external `tsc --noEmit` results, call counts, token usage, wall-clock time, revision cycles, and files revised.

Strategies:

- `baseline-one-shot`: one whole-project call, then external `tsc` measures leaked errors.
- `reactive-agent`: whole-project generation, render to disk, run external `tsc`, feed raw terminal output back, patch, repeat.
- `citl-batch`: one whole-project call, then each compiler feedback cycle revises all failing files in one call.
- `citl-filewise`: planner plus per-file generation, then compiler feedback revises failing files.

Efficiency metrics include `leakedErrors`, `compilerPasses`, and `estimatedAgentTurnsToClean`. The estimate treats one-shot failures as entering a downstream debug loop, using one repair turn per three leaked TypeScript errors.

The `reactive-agent` strategy is meant to approximate tools such as Cline at the loop level: an agent edits files, runs terminal validation, observes raw command output, then repairs. It is not an official Cline run.
