// What the backend was asked to open, for a spec to read, and the way to the issue.
import { view } from '/sdk/1/view.js'

await view.ready
document.getElementById('asked').textContent = JSON.stringify(view.params)
document.getElementById('issue').addEventListener('click', () => void view.request({}))
