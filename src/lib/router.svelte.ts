export type Route = 'library' | 'characters' | 'fitting' | 'sandbox'

const ROUTES: readonly Route[] = ['library', 'characters', 'fitting', 'sandbox']

function parse(hash: string): Route {
  const name = hash.replace(/^#/, '')
  return (ROUTES as readonly string[]).includes(name) ? (name as Route) : 'library'
}

class Router {
  current = $state<Route>(parse(location.hash))
  constructor() {
    addEventListener('hashchange', () => { this.current = parse(location.hash) })
  }
}

export const route = new Router()
