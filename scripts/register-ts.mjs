// Let `node --test` import the app's extensionless TypeScript graph.
import { register } from 'node:module'

register(new URL('./resolve-ts.mjs', import.meta.url))
