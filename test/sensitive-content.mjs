import assert from 'node:assert/strict'

const suspicious = [
  /[a-z]:[\\/](?:users|softwaredownload|dev-starter|dsh-acp-stream)\b/i,
  /\/(?:home|Users)\/[^/]+\//, /\.dsh[\\/]profiles/i, /(?<!\\)\.bak\b/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}/,
  /\bBearer\s+\S+/i, /\b(?:api[_-]?key|password|secret|access[_-]?token)\s*[:=]\s*['"]?[^\s'"]+/i,
  /[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}/i,
]

// 扫描只报告文件。文档图片限制为像素及显示参数，避免携带截图工具附带的文本信息。
export function inspectContent(name, bytes) {
  if (name.endsWith('.png')) {
    assert.ok(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'invalid PNG ' + name)
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const tag = bytes.toString('ascii', offset + 4, offset + 8)
      const length = bytes.readUInt32BE(offset)
      assert.ok(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'pHYs'].includes(tag), 'review PNG metadata in ' + name)
      offset += length + 12
      assert.ok(offset <= bytes.length, 'truncated PNG ' + name)
      if (tag === 'IEND') {
        assert.equal(offset, bytes.length, 'review trailing PNG data in ' + name)
        return
      }
    }
    assert.fail('missing PNG end in ' + name)
  }
  for (const pattern of suspicious) assert.ok(!pattern.test(bytes.toString()), 'review ' + name)
}
