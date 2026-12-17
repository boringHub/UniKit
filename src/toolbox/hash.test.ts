import { expect, it } from 'vitest';
import { convertTool } from './convert';
import { maxInputBytes } from './tools';

it.each([
  ['', 'd41d8cd98f00b204e9800998ecf8427e', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
  ['abc', '900150983cd24fb0d6963f7d28e17f72', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['你好，UniKit！😀\r\n', '75ce8660ec57c51b47dce8fcd9bf9f58', 'd3030da14df351812e8f11ad83d33f6d2bd72c8cf2b6c8098de7d6c0a423355a'],
])('matches MD5 and SHA-256 UTF-8 test vectors for %j', (input, md5, sha256) => {
  expect(convertTool({ mode: 'md5', input })).toMatchObject({ ok: true, output: md5 });
  expect(convertTool({ mode: 'sha256', input })).toMatchObject({ ok: true, output: sha256 });
});

it('does not silently replace invalid Unicode or hash a truncated input', () => {
  expect(convertTool({ mode: 'md5', input: '\ud800' })).toMatchObject({ ok: false });
  expect(convertTool({ mode: 'sha256', input: '😀'.repeat(maxInputBytes / 4 + 1) })).toMatchObject({ ok: false });
});
