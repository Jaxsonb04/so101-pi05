// Run from any directory with node docs/arm3d/check.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { worldMatrices } = require('./arm3d.js'); // Parses the same script the browser runs.
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const arm = JSON.parse(read('arm.json'));
const track = JSON.parse(read('track.json'));
const jointNames = ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll', 'gripper'];

assert.deepEqual(arm.joints.map(joint => joint.name), jointNames, 'joint order');
for (const { name, at, axis } of arm.joints) {
  assert(at.length === 3 && at.every(Number.isFinite), name + ': origin');
  assert(axis.length === 3 && axis.every(Number.isFinite), name + ': rotation axis');
  assert(Math.abs(Math.hypot(...axis) - 1) < .0001, name + ': axis must have unit length');
}

const bytes = Buffer.from(arm.bin, 'base64');
assert(bytes.length && bytes.toString('base64') === arm.bin, 'invalid mesh base64');
assert(arm.parts.length > 0 && arm.parts.length < 256, 'part IDs must fit in one byte');
const names = new Set();
const links = new Set();
let nextOffset = 0;
for (const { n, l, m, o, v, f, b } of arm.parts) {
  assert(typeof n === 'string' && n.length && !names.has(n), 'missing or duplicate part name');
  names.add(n);
  assert(Number.isInteger(l) && l >= 0 && l <= jointNames.length, n + ': bad link');
  links.add(l);
  assert(['print', 'servo', 'disc'].includes(m), n + ': bad material');
  assert(Number.isInteger(o) && o % 2 === 0 && o === nextOffset, n + ': bad offset');
  assert(Number.isInteger(v) && v > 0 && v <= 65536, n + ': bad vertex count');
  assert(Number.isInteger(f) && f > 0, n + ': bad triangle count');
  const normalsStart = o + v * 6;
  const indicesStart = normalsStart + v * 3 + v % 2;
  nextOffset = indicesStart + f * 6;
  assert(nextOffset <= bytes.length, n + ': part exceeds mesh buffer');
  if (v % 2) assert.equal(bytes[indicesStart - 1], 0, n + ': bad alignment padding');

  assert(Array.isArray(b) && b.length === 6 && b.every(Number.isFinite), n + ': invalid bounds');
  const actual = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let pos = o; pos < normalsStart; pos += 6) {
    for (let axis = 0; axis < 3; axis++) {
      const mm = bytes.readInt16LE(pos + 2 * axis) / 40;
      actual[axis] = Math.min(actual[axis], mm);
      actual[axis + 3] = Math.max(actual[axis + 3], mm);
    }
  }
  assert(b.every((mm, i) => Math.abs(mm - actual[i]) <= .05000001),
    n + ': bounds do not match vertices to one decimal place');
  assert(b.slice(0, 3).every((mm, i) => mm <= b[i + 3]), n + ': inverted bounds');
  for (let offset = indicesStart; offset < nextOffset; offset += 2) {
    assert(bytes.readUInt16LE(offset) < v, n + ': triangle index is out of range');
  }
}
assert.equal(nextOffset, bytes.length, 'unclaimed bytes at the end of the mesh');
assert.equal(links.size, jointNames.length + 1, 'missing parts for a link');

const apply = (m, [x, y, z]) => [0, 1, 2].map(i => x * m[i] + y * m[i + 4] + z * m[i + 8] + m[i + 12]);
function near(actual, expected, message) {
  assert(actual.every((x, i) => Math.abs(x - expected[i]) < 1e-8),
    message + ' (' + actual.join(', ') + ' instead of ' + expected.join(', ') + ')');
}

const zero = worldMatrices(arm.joints, jointNames.map(() => 0));
assert.equal(zero.length, jointNames.length + 1, 'one world matrix per link');
for (const [i, matrix] of zero.entries()) {
  for (const { name, at } of arm.joints) {
    near(apply(matrix, at), at, 'zero pose link ' + i + ' moves joint origin ' + name);
  }
}
const angles = [23, -34, 51, -19, 44, 28];
const turned = worldMatrices(arm.joints, angles);
for (const [i, joint] of arm.joints.entries()) {
  near(apply(turned[i + 1], joint.at), apply(turned[i], joint.at), joint.name + ': pivot drifts');
}

// Check the nonzero chain against rotations of a point in reverse link order.
function rotatePoint(p, { at, axis }, angle) {
  const k = axis.map(x => x / Math.hypot(...axis));
  const q = p.map((x, i) => x - at[i]);
  const cross = [k[1]*q[2] - k[2]*q[1], k[2]*q[0] - k[0]*q[2], k[0]*q[1] - k[1]*q[0]];
  const along = k.reduce((sum, x, i) => sum + x * q[i], 0);
  const radians = angle * Math.PI / 180;
  const c = Math.cos(radians), s = Math.sin(radians);
  return at.map((x, i) => x + c * q[i] + s * cross[i] + (1 - c) * along * k[i]);
}
const tip = [398, 15, 255];
for (let link = 1; link < turned.length; link++) {
  let expected = tip;
  for (let j = link - 1; j >= 0; j--) expected = rotatePoint(expected, arm.joints[j], angles[j]);
  near(apply(turned[link], tip), expected, 'link ' + link + ': wrong rotation or matrix order');
}

assert.equal(track.hz, 15, 'replay sample rate');
assert.equal(track.samples.length, 615, 'track length must be 615 frames');
const lines = read('../../media/2026-11-10-first-pass-joints.csv').trim().split(/\r?\n/);
const columns = lines.shift().split(',');
const measured = jointNames.map(name => columns.indexOf(name + '_measured'));
assert(measured.every(i => i >= 0), 'missing measured channels in the source CSV');
assert.equal(lines.length, 1229, 'source track length must be 1229 frames');
for (const [i, sample] of track.samples.entries()) {
  assert(Array.isArray(sample) && sample.length === 6, 'track frame ' + i + ': expected six channels');
  const source = lines[i * 2].split(',');
  for (const [j, value] of sample.entries()) {
    const channel = 'track frame ' + i + ', ' + jointNames[j];
    const inRange = j === 5 ? value >= 0 && value <= 100 : Math.abs(value) <= 180;
    assert(Number.isFinite(value) && inRange, channel + ': out of range');
    assert(Math.abs(value * 10 - Math.round(value * 10)) < 1e-8, channel + ': expected one decimal place');
    assert(Math.abs(value - Number(source[measured[j]])) <= .05000001, channel + ': differs from measured CSV');
  }
}
assert.deepEqual(track.releases, [7.833, 24.233, 29.067, 34.967], 'releases from the four annotated holds');
console.log('Passed: binary mesh, bounds, joint matrices, 615 recorded samples, releases, and browser script syntax.');
