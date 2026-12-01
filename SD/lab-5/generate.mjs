import {writeFile} from 'node:fs/promises';
import {buildApp} from './app.mjs';
const app=await buildApp();
await writeFile(new URL('./openapi.json',import.meta.url),JSON.stringify(app.swagger(),null,2)+'\n');
await app.close();
console.log('openapi.json generat din rute și modele.');
