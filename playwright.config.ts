import {defineConfig} from '@playwright/test';
export default defineConfig({
 testDir:'tests/e2e',fullyParallel:false,workers:2,
 use:{baseURL:'http://127.0.0.1:4173', viewport:{width:1440,height:900},
 launchOptions:{executablePath:process.env.CHROMIUM_PATH,args:['--disable-dev-shm-usage']}},
 webServer:{command:'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',url:'http://127.0.0.1:4173',reuseExistingServer:false},
});
