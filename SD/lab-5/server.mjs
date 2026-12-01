import {buildApp} from './app.mjs';
const app=await buildApp({docs:true});
await app.listen({host:'127.0.0.1',port:8765});
console.log('Swagger UI: http://127.0.0.1:8765/docs/ — contract, fără business implementat.');
