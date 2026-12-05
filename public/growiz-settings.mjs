import { loadingMarkup } from './growiz-loading.mjs'

const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const date = value => value ? new Date(value).toLocaleString(undefined, { dateStyle:'medium', timeStyle:'short' }) : 'Not yet'
const size = value => value == null ? '—' : value < 1024 ? `${value} B` : `${(value/1024).toFixed(1)} KB`
async function request(url, options) {
 const response = await fetch(url, options)
 const body = await response.json()
 if (!response.ok) throw new Error(response.status === 409 ? 'Settings changed elsewhere. Refresh this page before saving again.' : body.error || 'Request failed.')
 return body
}
export async function drawLegacySettings(app) {
 app.innerHTML = loadingMarkup('dialog')
 try {
  const [{settings}, backups] = await Promise.all([request('/api?route=crm&scope=settings'),request('/api/growiz/backups')])
  if (!app.isConnected || location.hash !== '#settings') return
  app.innerHTML = `<div style="max-width:720px"><div class="heading"><h1>Settings</h1></div><section class="panel"><h2>Basic settings</h2><form id="settings-form"><label>Agency name <input name="name" maxlength="180" required value="${escape(settings.name)}"></label><label>Support / contact email <input name="email" type="email" maxlength="254" value="${escape(settings.email)}"></label><label>Timezone <input name="timezone" required maxlength="100" value="${escape(settings.timezone)}"></label><label>Default currency <select name="currency">${['PKR','USD','GBP','AUD'].map(x=>`<option ${x===settings.currency?'selected':''}>${x}</option>`).join('')}</select></label><button class="primary" type="submit">Save</button><p role="status"></p></form></section><section class="panel"><div class="heading"><h2>Backups</h2><button class="secondary" type="button" id="backup-now">Back up now</button></div><p>Automatic daily backup · Last backup: ${escape(date(backups.lastBackup))} · Next: ${escape(date(backups.nextBackup))}</p><div id="backup-list"></div><p id="backup-status" role="status"></p></section></div>`
  const form = app.querySelector('#settings-form'), list = app.querySelector('#backup-list'), button = app.querySelector('#backup-now')
  const render = data => { list.innerHTML = data.backups.length ? data.backups.map(row => `<div class="row"><span>${escape(date(row.created_at))} · ${escape(size(row.size_bytes))} · ${row.status==='completed'?'Completed':'Failed'} · ${row.trigger==='auto'?'Automatic':'Manual'}</span>${row.status==='completed'?`<a class="secondary" href="/api/growiz/backups/${encodeURIComponent(row.id)}/download">Download</a>`:'<button class="secondary" disabled>Download</button>'}</div>`).join('') : '<p>No backups yet. The first backup runs automatically tonight.</p>' }
  render(backups)
  form.onsubmit = async event => { event.preventDefault(); const submit = form.querySelector('button'); submit.disabled=true; try { const data = Object.fromEntries(new FormData(form)); const saved = await request('/api?route=crm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'settings',data:{...data,version:settings.version}})}); settings.version=saved.settings.version; form.querySelector('[role=status]').textContent='Settings saved.' } catch (error) { form.querySelector('[role=status]').textContent=error.message } finally { submit.disabled=false } }
  button.onclick = async () => { button.disabled=true; button.innerHTML=loadingMarkup('login')+' Backing up…'; try { await request('/api/growiz/backups',{method:'POST'}); app.querySelector('#backup-status').textContent='Backup completed.' } catch(error) { app.querySelector('#backup-status').textContent=error.message } finally { try { render(await request('/api/growiz/backups')) } catch(error) { app.querySelector('#backup-status').textContent=error.message } button.disabled=false; button.textContent='Back up now' } }
 } catch(error) { if(app.isConnected) app.innerHTML=`<p role="alert">${escape(error.message)}</p>` }
}
