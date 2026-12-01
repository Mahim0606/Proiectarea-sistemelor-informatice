import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import SwaggerParser from '@apidevtools/swagger-parser';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import {buildApp} from './app.mjs';

test('OpenAPI generat este valid, complet și identic cu sursa', async()=>{
  const app=await buildApp();
  const spec=JSON.parse(await readFile(new URL('./openapi.json',import.meta.url)));
  assert.deepEqual(spec,app.swagger());
  await SwaggerParser.validate(structuredClone(spec));
  const operations=Object.values(spec.paths).flatMap(p=>Object.entries(p).filter(([m])=>['get','post','delete'].includes(m)).map(([,op])=>op));
  assert.equal(operations.length,8);
  for(const op of operations){assert.deepEqual(op.security,[{bearerAuth:[]}]);assert.ok(op.responses['400']);assert.ok(!op.responses['422']);}
  const deref=await SwaggerParser.dereference(structuredClone(spec));
  const ajv=new Ajv({strict:false});addFormats(ajv);
  let examples=0;
  for(const path of Object.values(deref.paths)) for(const op of Object.values(path)) for(const response of Object.values(op.responses||{})) {
    const media=response.content?.['application/json'];
    if(!media)continue;
    const validate=ajv.compile(media.schema);
    for(const {value} of Object.values(media.examples||{})){assert.ok(validate(value),JSON.stringify(validate.errors));examples++;}
  }
  assert.ok(examples>=15,`Exemple găsite: ${examples}`);
  assert.ok(spec.paths['/v1/stocks'].get.responses['200'].content['application/json'].examples.filtered);
  assert.ok(spec.paths['/v1/stocks'].get.responses['200'].content['application/json'].examples.empty);
  await app.close();
});

test('Autentificarea implicită respinge orice token; stub-urile nu acordă acces',async()=>{
  const app=await buildApp();
  for(const headers of [{},{authorization:'Bearer invented'}]){
    const r=await app.inject({url:'/v1/me/watchlist',headers});
    assert.equal(r.statusCode,401);assert.equal(r.json().error.code,'authentication_required');
  }
  await app.close();
});

test('Validarea întoarce 400 și respinge câmpurile controlate de server',async()=>{
  const app=await buildApp({verifyToken:async token=>token==='test-only'?{sub:'external-test-user'}:null});
  const headers={authorization:'Bearer test-only'};
  const cases=[
    {url:'/v1/stocks?size=21'}, {url:'/v1/stocks?page=0'},
    {url:'/v1/stocks?q=%20%20'}, {url:'/v1/stocks?exchange=OTHER'},
    {url:'/v1/stocks?ownerId=other'}, {url:'/v1/stocks/bad!'},
    {url:'/v1/stocks/stk_aapl/history?from=2026-11-30&to=2026-11-01'},
    {url:'/v1/stocks/stk_aapl/history?from=2026-02-30&to=2026-03-01'},
    {method:'POST',url:'/v1/me/watchlist/items',payload:{stockId:'stk_aapl',ownerId:'other'}},
    {method:'POST',url:'/v1/me/watchlist/items',payload:{stockId:'stk_aapl',addedAt:'2026-12-01T00:00:00Z'}},
    {method:'POST',url:'/v1/me/watchlist/items',payload:{}},
    {method:'POST',url:'/v1/me/watchlist/items',payload:'{',headers:{...headers,'content-type':'application/json'}}
  ];
  for(const c of cases){const r=await app.inject({headers,...c});assert.equal(r.statusCode,400,c.url);assert.equal(r.json().error.code,'invalid_request');}
  const valid=await app.inject({url:'/v1/stocks?q=APP',headers});assert.equal(valid.statusCode,501);
  const post=await app.inject({method:'POST',url:'/v1/me/watchlist/items',headers,payload:{stockId:'stk_aapl'}});assert.equal(post.statusCode,501);
  await app.close();
});
