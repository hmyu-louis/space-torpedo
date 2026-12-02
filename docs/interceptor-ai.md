# Kestrel interceptor AI

Kestrel is the default pilot for every AI-controlled Red and Green slot in live Dogfight and for the carrier's Red and Blue wings during combat. Red follows its assigned sector. Blue patrols its guard radius and prioritizes point defense. The game handles those orders around the shared model.

## Current revision

| Field | Value |
| --- | --- |
| Revision | Kestrel v1, 2026-12-02 |
| Checkpoint | Seed 3178 continuation with the −0.50 mutual beam kill reward |
| Checkpoint SHA-256 | `8292a8be7b872c03ff39bb216556a902742146bad2ed71f29a3f2889138e2a02` |
| Starting checkpoint | Seed 3175 after 540,672 decisions from Generation 3 |
| Continuation | 540,672 additional decisions, 24 CPU workers, batched opponent inference, seven frozen opponents |
| Training rules | Two-hit duels, 90 s limit, 0.20 s steering lead, 0.10 s beam charge-up |
| Browser format | 39 inputs, two 64-unit tanh layers, and 21 logits grouped as 16 movement, 3 roll, and 2 fire choices |

In the live 4v4 comparison against the previous model, Kestrel won **348 of 400 matches** across 200 paired layouts. It won 174 as Red and 174 as Green. The previous model won 51, and one match was a draw. There were zero timeouts.

The training records are in the adjacent `interceptor-rl` workspace.

- The checkpoint is `runs/cpu-duel-seed-3175-batched-continuation-800/self-play-ppo.zip`.
- Training settings, opponent hashes, and the 1v1 evaluation are in `runs/cpu-duel-seed-3175-batched-continuation-800/evaluation.json`.
- The side-swapped 4v4 comparison is in `runs/cpu-team-4v4-red-vs-green-live/evaluation.json`.

## Revising the model

1. Keep the current checkpoint and its evaluation as the baseline. Test the candidate on the same fresh layouts in both color assignments. Record wins, draws, timeouts, and boundary exits.
2. From `interceptor-rl`, export the selected checkpoint to the [browser weights file](../src/kestrel-interceptor-weights.js). The exporter checks the model shape and writes the checkpoint SHA-256 into the generated file.

   ```powershell
   $checkpoint = 'runs/cpu-duel-seed-3175-batched-continuation-800/self-play-ppo.zip'
   .\.venv\Scripts\python.exe export_carrier_actor.py $checkpoint ../space-torpedo/src/kestrel-interceptor-weights.js
   node --test live-dogfight.test.mjs carrier-ai.test.mjs replay.test.mjs
   npm run build --prefix ../space-torpedo
   ```

3. Update this record with the new revision, checkpoint path, hash, and evaluation. Check that live Dogfight and carrier combat both use the shared actor.

The previous 4v4 parent is available in `src/carrier-interceptor-weights.js` for historical comparisons.
