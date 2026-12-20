import { readFile } from 'node:fs/promises'
import { parseAndValidateConfigJson } from '../src/lib/experiment/config.ts'
import { decideAssignment } from '../src/lib/experiment/hash.ts'
import { signVisitorCookieValue } from '../src/lib/experiment/visitor-identity.ts'

const raw = (await readFile('experiments/catering-menu/v1.json', 'utf8')).replace(
  /\r\n/g,
  '\n',
)
const parsed = parseAndValidateConfigJson(raw)
if (!parsed.ok) throw new Error('bad config')

const secret = 'local-dev-assignment-hmac-secret-not-for-production'
const vSecret = 'local-dev-visitor-signing-secret-not-for-production'

async function findDecision(target: 'A' | 'B' | 'OUT') {
  for (let i = 0; i < 200_000; i++) {
    const visitorId = `vid_verify_${target}_${i}`
    const d = await decideAssignment({
      secret,
      visitorId,
      config: parsed.config,
    })
    if (d.decision === target) return visitorId
  }
  throw new Error(`no ${target}`)
}

for (const target of ['A', 'B', 'OUT'] as const) {
  const visitorId = await findDecision(target)
  const cookie = await signVisitorCookieValue(vSecret, visitorId)
  const res = await fetch('http://localhost:3000/restaurant/resto-harbor-bowl', {
    headers: { Cookie: `noshly_visitor_v1=${cookie}` },
  })
  const html = await res.text()
  const match = html.match(/experiment:\$R\[[^\]]+\]=\{[^;]+\}/)
  console.log(
    JSON.stringify(
      {
        target,
        visitorId,
        status: res.status,
        cacheControl: res.headers.get('cache-control'),
        showToggleBangZero: /showToggle:!0/.test(html),
        showToggleBangOne: /showToggle:!1/.test(html),
        hasMenuMode: html.includes('Menu mode'),
        layoutTreatment: /layout:"treatment"/.test(html),
        layoutControl: /layout:"control"/.test(html),
        experimentSnippet: match?.[0]?.slice(0, 240) ?? null,
      },
      null,
      2,
    ),
  )
}
