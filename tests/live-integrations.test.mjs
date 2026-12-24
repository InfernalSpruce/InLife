import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLiveService, liveServiceLink } from '../src/embeddedSources.ts'
import { browserSecurityHeaders, widgetSecurityPolicy } from '../scripts/browser-security-headers.mjs'

test('CodePen and Miro links are normalized to fixed provider URLs', () => {
  assert.equal(isLiveService('codepen'), true)
  assert.equal(isLiveService('miro'), true)
  assert.deepEqual(liveServiceLink('codepen', 'https://codepen.io/example/pen/XWJPxpZ?evil=https://evil.test'), {
    original: 'https://codepen.io/example/pen/XWJPxpZ', iframe: 'https://codepen.io/example/embed/XWJPxpZ?default-tab=result',
  })
  assert.deepEqual(liveServiceLink('miro', 'https://miro.com/app/board/o9J_kkQxX78=/?accessToken=secret'), {
    original: 'https://miro.com/app/board/o9J_kkQxX78=/',
    iframe: 'https://miro.com/app/live-embed/o9J_kkQxX78=/?autoplay=true&embedMode=view_only_without_ui',
  })
  assert.equal(liveServiceLink('codepen', 'https://codepen.io/example/embed/XWJPxpZ').original, 'https://codepen.io/example/pen/XWJPxpZ')
  assert.equal(liveServiceLink('miro', 'https://miro.com/app/live-embed/o9J_kkQxX78=/').original, 'https://miro.com/app/board/o9J_kkQxX78=/')
})

test('service links reject arbitrary domains, credentials, malformed IDs and protocols', () => {
  for (const address of ['http://codepen.io/example/pen/abc', 'https://user@codepen.io/example/pen/abc',
    'https://codepen.io.evil.test/example/pen/abc', 'https://codepen.io/example/pen/%2Fabc', 'https://codepen.io/example/pen/abc/extra',
    'https://codepen.io:8443/example/pen/abc', 'https://codepen.io/example/full/abc', 'javascript:alert(1)']) {
    assert.equal(liveServiceLink('codepen', address), undefined, address)
  }
  for (const address of ['https://miro.com.evil.test/app/board/o9J_kkQxX78=', 'http://miro.com/app/board/o9J_kkQxX78=',
    'https://user@miro.com/app/board/o9J_kkQxX78=', 'https://miro.com/app/board/o9J_kkQxX78=/more', 'https://miro.com/app/board/%2Fmalicious',
    'https://miro.com/app/board/x']) assert.equal(liveServiceLink('miro', address), undefined, address)
})

test('providers are only added to the application frame policy, not the widget sandbox', () => {
  const policies = browserSecurityHeaders['Content-Security-Policy'].split('; ')
  for (const domain of ['https://codepen.io', 'https://miro.com']) {
    assert.ok(policies.find(policy => policy.startsWith('frame-src ')).includes(domain))
    assert.ok(!policies.find(policy => policy.startsWith('script-src ')).includes(domain))
    assert.ok(!widgetSecurityPolicy.includes(domain))
  }
})
