import { mount, unmount } from 'svelte'
import './styles/base.css'
import DesktopStartup from './lib/ui/DesktopStartup.svelte'
import { language } from './lib/settings/language.svelte'
import './lib/theme.svelte'

const target = document.getElementById('app')!
const loadApplication = () => import('./App.svelte')

// Desktop-only presentation for loading the application module. The same main
// frame mounts the ordinary app; Host, account and fit operations stay with
// their existing owners. Loading this document or mounting it is not Host readiness.
async function startDesktop() {
  document.documentElement.lang = language.current
  const presentation = document.createElement('div')
  target.before(presentation)
  target.inert = true
  const splash = mount(DesktopStartup, { target: presentation, props: { failed: false } })
  let active = true
  const retire = () => { active = false }
  window.addEventListener('pagehide', retire, { once: true })

  try {
    const { default: App } = await loadApplication()
    if (!active || !target.isConnected) return
    mount(App, { target })
  } catch {
    if (!active || !target.isConnected) return
    // Show a terminal localized error, not an endless scan or a private error
    // string. The existing native window controls remain available.
    target.hidden = true
    void unmount(splash)
    mount(DesktopStartup, { target: presentation, props: { failed: true } })
    return
  } finally {
    window.removeEventListener('pagehide', retire)
  }

  const focused = document.activeElement
  const action = focused instanceof HTMLButtonElement && presentation.contains(focused)
    ? focused.dataset.windowAction : undefined
  void unmount(splash)
  presentation.remove()
  target.inert = false
  if (action && document.activeElement === document.body) {
    Array.from(target.querySelectorAll<HTMLButtonElement>('button[data-window-action]'))
      .find(button => button.dataset.windowAction === action)?.focus()
  }
}

if (window.fitlabWindow) void startDesktop()
else void loadApplication().then(({ default: App }) => mount(App, { target }))
