export type Route = 'library' | 'characters' | 'fitting' | 'sandbox'
type WorkPage = 'library' | 'fitting'

const ROUTES: readonly Route[] = ['library', 'characters', 'fitting', 'sandbox']

function parse(hash: string): Route {
  const name = hash.replace(/^#/, '')
  return (ROUTES as readonly string[]).includes(name) ? (name as Route) : 'library'
}

class Router {
  current = $state<Route>(parse(location.hash))
  lastWorkPage = $state<WorkPage>(this.current === 'fitting' ? 'fitting' : 'library')

  constructor() {
    addEventListener('hashchange', () => {
      const next = parse(location.hash)
      if (next === 'library' || next === 'fitting') this.lastWorkPage = next
      this.current = next
    })
  }
}

export const route = new Router()
