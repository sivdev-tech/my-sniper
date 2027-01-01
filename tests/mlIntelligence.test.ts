import assert from 'node:assert/strict';
import {
  evaluateMlPaperEntry,
  PHASE3_READINESS_SNAPSHOT,
  resolveEffectiveMlMode,
} from '../src/engine/mlIntelligence';

// 1. Fail-closed mode resolution
assert.equal(resolveEffectiveMlMode('ML_SHADOW', 'MODEL_NOT_READY'), 'RULE_ONLY');
assert.equal(resolveEffectiveMlMode('ML_ASSISTED_PAPER', 'MODEL_NOT_READY'), 'RULE_ONLY');
assert.equal(resolveEffectiveMlMode('ML_ASSISTED_PAPER', 'PROTOTYPE_ONLY'), 'RULE_ONLY');
assert.equal(resolveEffectiveMlMode('ML_ASSISTED_PAPER', 'SHADOW_ELIGIBLE', false), 'ML_SHADOW');
assert.equal(resolveEffectiveMlMode('ML_ASSISTED_PAPER', 'SHADOW_ELIGIBLE', true), 'ML_ASSISTED_PAPER');

// 2. MODEL_NOT_READY never invents probabilities and always blocks live execution
const blocked = evaluateMlPaperEntry({
  candidateId: 'ml-test-1',
  requestedMode: 'ML_ASSISTED_PAPER',
  modelStatus: 'MODEL_NOT_READY',
  forecastValidationStatus: 'READY' as never,
  lotSize: 1,
  quoteAgeSeconds: 120,
  mlProbability: 0.99,
  executionContext: {
    mode: 'AUTOMATED_PAPER',
    armed: false,
    killSwitch: true,
    liveTradingEnabled: false,
    dataFresh: false,
    exactContract: true,
    quantity: 65,
    lotSize: 65,
  },
});

assert.equal(blocked.evaluation.effectiveMode, 'RULE_ONLY');
assert.equal(blocked.evaluation.mlProbability, null);
assert.equal(blocked.evaluation.abstained, true);
assert.equal(blocked.evaluation.liveExecutionAllowed, false);
assert.equal(blocked.paperEntryAllowed, false);
assert.equal(blocked.executionGate.allowed, false);

// 3. Even if model were SHADOW_ELIGIBLE, killSwitch / LIVE_DISABLED / unverified provenance veto entry
const liveBlocked = evaluateMlPaperEntry({
  candidateId: 'ml-test-2',
  requestedMode: 'ML_ASSISTED_PAPER',
  modelStatus: 'SHADOW_ELIGIBLE',
  forecastValidationStatus: 'VERIFIED',
  lotSize: 65,
  quoteAgeSeconds: 2,
  mlProbability: 0.85,
  executionContext: {
    mode: 'LIVE_DISABLED',
    armed: true,
    killSwitch: false,
    liveTradingEnabled: true,
    dataFresh: true,
    exactContract: true,
    quantity: 65,
    lotSize: 65,
  },
});
assert.equal(liveBlocked.paperEntryAllowed, false);
assert.equal(liveBlocked.executionGate.allowed, false);

// 4. Snapshot metadata stays honest
assert.equal(PHASE3_READINESS_SNAPSHOT.modelStatus, 'MODEL_NOT_READY');
assert.equal(PHASE3_READINESS_SNAPSHOT.allowedMode, 'RULE_ONLY');
assert.equal(PHASE3_READINESS_SNAPSHOT.liveExecutionAllowed, false);
assert.equal(PHASE3_READINESS_SNAPSHOT.autoExecutionArmed, false);

console.log('mlIntelligence tests passed (4 assertions groups).');
