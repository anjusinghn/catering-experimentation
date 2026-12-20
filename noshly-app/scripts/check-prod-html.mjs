import fs from 'node:fs'
import path from 'node:path'

const dir = path.resolve('tmp-checks')
const files = ['default.html', 'attack.html', 'home.html']

for (const file of files) {
  const html = fs.readFileSync(path.join(dir, file), 'utf8')
  console.log('---', file)
  console.log('has Menu mode', html.includes('Menu mode'))
  console.log('has radiogroup', html.includes('radiogroup'))
  console.log('has Dev preview', html.includes('Dev preview'))
  console.log('has Miso', html.includes('Miso Glazed'))
  console.log(
    'layout control',
    html.includes('"layout":"control"') || html.includes('layout:"control"'),
  )
  console.log(
    'layout treatment',
    html.includes('"layout":"treatment"') || html.includes('layout:"treatment"'),
  )
  console.log('showDevBar true', /showDevBar:!0|showDevBar":true/.test(html))
  console.log('showDevBar false', /showDevBar:!1|showDevBar":false/.test(html))
  console.log('showToggle true', /showToggle:!0|"showToggle":true/.test(html))
  console.log('showToggle false', /showToggle:!1|"showToggle":false/.test(html))
}
