const experiments = [
  { path: 'video', title: 'Video streaming', load: () => import('./experiments/video') },
  { path: 'chat', title: 'Chat', load: () => import('./experiments/chat') },
]

const path = location.pathname.replaceAll('/', '') || experiments[0].path
const current = experiments.find((experiment) => experiment.path === path)
const main = document.querySelector('main')!

// Plain links: loading a new page closes the previous experiment's connections and media.
document.querySelector('nav')!.append(
  ...experiments.map((experiment) => {
    const link = document.createElement('a')
    link.href = `/${experiment.path}`
    link.textContent = experiment.title
    if (experiment === current) link.setAttribute('aria-current', 'page')
    return link
  }),
)

if (current) {
  document.title = `${current.title} · XConn demos`
  current.load().then(({ mount }) => mount(main))
} else {
  main.textContent = 'There is no experiment here. Choose one from the menu.'
}
