import router from '@adonisjs/core/services/router'
import { GetFrontendModules } from '@antelopejs/interface-dms'
import { GetClientBaseUrl } from '@antelopejs/interface-dms/client-base-url'
import dmsConfig from '#config/dms'

router.get('/', () => ({
  host: 'adonisjs',
  dms: { modules: Object.keys(dmsConfig.modules) },
}))

router.get('/dms/info', async () => {
  const frontendModules = await GetFrontendModules()
  return {
    servedBy: 'adonis',
    clientBaseUrl: await GetClientBaseUrl(),
    frontendModules: frontendModules.map((module) => module.name),
  }
})
