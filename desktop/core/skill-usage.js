// Desktop only. Keep transcript contents and the per-file cursor table in the
// worker. The renderer receives only totals and the requested recent uses.
import { Worker } from 'node:worker_threads'

export class SkillUsage {
  constructor({ file, roots, context = () => ({}) }) {
    this.file = file
    this.roots = roots
    this.context = context
    this.requests = new Map()
    this.next = 0
  }

  refresh(query = {}) {
    if (!this.worker) {
      const worker = this.worker = new Worker(new URL('./skill-index.js', import.meta.url), { workerData: { file: this.file } })
      worker.on('message', ({ id, result, error }) => {
        const job = this.requests.get(id)
        this.requests.delete(id)
        if (error) job.reject(new Error(error))
        else job.resolve(result)
        if (!this.requests.size) worker.unref()
      })
      const end = (err) => {
        if (this.worker !== worker) return
        this.worker = null
        for (const job of this.requests.values()) job.reject(err)
        this.requests.clear()
      }
      worker.once('error', end)
      worker.once('exit', () => end(new Error('Skill counting stopped')))
    }
    const id = ++this.next
    const input = query.cached ? {} : { roots: this.roots(), ...this.context() }
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject })
      this.worker.ref()
      this.worker.postMessage({ ...input, id, query })
    })
  }

  close() { return this.worker?.terminate() }
}
