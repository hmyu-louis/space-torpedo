import kestrelWeights from './kestrel-interceptor-weights.js';

function readWeights(encoded) {
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  return Float32Array.from({ length: bytes.length / 4 }, (_, index) => view.getFloat32(index * 4, true));
}

function dense(weights, input, output, offset, activate) {
  const width = input.length;
  const bias = offset + width * output.length;
  for (let row = 0; row < output.length; row++) {
    let value = weights[bias + row];
    const start = offset + row * width;
    for (let column = 0; column < width; column++) value += weights[start + column] * input[column];
    output[row] = activate ? Math.tanh(Math.fround(value)) : value;
  }
  return bias + output.length;
}

function bestAction(logits, start, end) {
  let best = start;
  for (let index = start + 1; index < end; index++) {
    if (logits[index] > logits[best]) best = index;
  }
  return best - start;
}

export function createCarrierInterceptorActor(encoded) {
  const inputs = new Float32Array(39);
  const hidden = new Float32Array(64);
  const nextHidden = new Float32Array(64);
  const logits = new Float32Array(21);
  let weights;
  return (observation) => {
    weights ??= readWeights(encoded);
    inputs.set(observation);
    const first = dense(weights, inputs, hidden, 0, true);
    const second = dense(weights, hidden, nextHidden, first, true);
    dense(weights, nextHidden, logits, second, false);
    return [bestAction(logits, 0, 16), bestAction(logits, 16, 19), bestAction(logits, 19, 21)];
  };
}

export const kestrelInterceptorActions = createCarrierInterceptorActor(kestrelWeights);
