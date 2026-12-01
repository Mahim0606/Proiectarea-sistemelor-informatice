import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUI from '@fastify/swagger-ui';

const str = (description, extra = {}) => ({type: 'string', description, ...extra});
const time = description => str(description, {format: 'date-time'});
const nullable = schema => ({...schema, nullable: true});
const obj = (properties, required = Object.keys(properties)) => ({type: 'object', additionalProperties: false, properties, required});
const ref = name => ({$ref: `${name}#`});
const amount = str('Sumă zecimală în moneda de cotare, fără conversie.', {pattern: '^\\d+(\\.\\d{1,6})?$'});
const stockId = str('Identitate stabilă a instrumentului, distinctă de simbol.', {pattern: '^stk_[a-z0-9]{1,32}$', examples: ['stk_aapl']});
const page = {type:'integer', minimum:1, maximum:100, default:1};
const size = {type:'integer', minimum:1, maximum:20, default:20};
const nextPage = {type:'integer', minimum:2, maximum:100, nullable:true};
const freshness = str('Derivată la răspuns; nu reprezintă starea cache-ului.', {enum:['accepted','delayed','unavailable']});
export const stockExample = {stockId:'stk_aapl',symbol:'AAPL',name:'Apple Inc.',exchange:'NASDAQ',currency:'USD',instrumentType:'common_stock',active:true};
export const examples = {
  stocks: {items:[stockExample],page:1,size:20,total:1,nextPage:null,catalogSyncedAt:'2026-12-01T12:00:00Z',freshness:'accepted'},
  empty: {items:[],page:1,size:20,total:0,nextPage:null,catalogSyncedAt:'2026-12-01T12:00:00Z',freshness:'accepted'},
  trending: {items:[{...stockExample,rank:1,volume:148250}],page:1,size:20,total:1,nextPage:null,asOf:'2026-11-30',computedAt:'2026-12-01T12:00:00Z'},
  price: {stockId:'stk_aapl',price:'220.15',currency:'USD',providerTs:'2026-12-01T14:15:00Z',freshness:'accepted'},
  unavailable: {stockId:'stk_aapl',price:null,currency:'USD',providerTs:'2026-12-01T13:00:00Z',freshness:'unavailable'},
  history: {stockId:'stk_aapl',interval:'1d',currency:'USD',items:[{date:'2026-11-30',open:'219.80',high:'220.40',low:'219.75',close:'220.15',volume:148250,providerTs:'2026-11-30T21:00:00Z'}],page:1,size:20,total:1,nextPage:null},
  watchlist: {watchlistId:'wl_demo',items:[{stockId:'stk_aapl',addedAt:'2026-12-01T14:30:00Z'}],page:1,size:20,total:1,nextPage:null},
  member: {stockId:'stk_aapl',addedAt:'2026-12-01T14:30:00Z'},
  error: {error:{code:'invalid_request',message:'Parametrii cererii sunt invalizi.'}}
};
export const schemas = {
  Error: obj({error:obj({code:str('Cod stabil'),message:str('Mesaj pentru utilizator')})}),
  Stock: obj({stockId,symbol:str('Simbol de cotare'),name:str('Numele emitentului'),exchange:str('Piață',{enum:['NASDAQ','NYSE']}),currency:str('Moneda de cotare',{pattern:'^[A-Z]{3}$'}),instrumentType:str('Tip acceptat',{enum:['common_stock']}),active:{type:'boolean'}}),
  Price: obj({stockId,price:nullable(amount),currency:str('Monedă',{pattern:'^[A-Z]{3}$'}),providerTs:nullable(time('Ora furnizorului; null dacă prețul lipsește.')),freshness}),
  DailyBar: obj({date:str('Zi de tranzacționare în America/New_York',{format:'date'}),open:amount,high:amount,low:amount,close:amount,volume:{type:'integer',minimum:0},providerTs:time('Marcajul sursei pentru ultima bară inclusă')}),
  WatchlistItem: obj({stockId,addedAt:time('Ora adăugării confirmate; controlată de server')}),
  AddWatchlistItem: obj({stockId}),
};
const pagination = {page:{type:'integer',minimum:1,maximum:100},size:{type:'integer',minimum:1,maximum:20},total:{type:'integer',minimum:0},nextPage};
schemas.StockList = obj({items:{type:'array',maxItems:20,items:ref('Stock')},...pagination,catalogSyncedAt:time('Ultima sincronizare completă acceptată'),freshness});
schemas.TrendingItem = obj({...schemas.Stock.properties,rank:{type:'integer',minimum:1},volume:{type:'integer',minimum:0}});
schemas.TrendingList = obj({items:{type:'array',maxItems:20,items:ref('TrendingItem')},...pagination,asOf:str('Ultima zi completă de tranzacționare',{format:'date'}),computedAt:time('Ora construirii clasamentului')});
schemas.History = obj({stockId,interval:str('Agregare zilnică',{enum:['1d']}),currency:str('Monedă'),items:{type:'array',maxItems:20,items:ref('DailyBar')},...pagination});
schemas.Watchlist = obj({watchlistId:str('Identitatea listei private'),items:{type:'array',maxItems:20,items:ref('WatchlistItem')},...pagination});

const errorCodes = {400:'invalid_request',401:'authentication_required',404:'not_found',409:'stock_inactive',429:'rate_limited',501:'not_implemented',503:'service_unavailable'};
const errorResponses = statuses => Object.fromEntries(statuses.map(status => [status,{
  ...ref('Error'),description:`${status}: ${errorCodes[status]}`,
  ...(status===429||status===503 ? {headers:{'Retry-After':{type:'integer',minimum:1,description:'Secunde până la reîncercare'}}} : {}),
  'x-examples':{error:{summary:`Eroare ${status}`,value:{error:{code:errorCodes[status],message:'Operația nu poate fi finalizată.'}}}}
}]));
const success = (model, entries, description='Rezultat disponibil') => ({...ref(model),description,'x-examples':Object.fromEntries(Object.entries(entries).map(([name,value])=>[name,{value}]))});
const pathParams = obj({stockId});

export async function buildApp({verifyToken = async () => null, docs = false} = {}) {
  const app = Fastify({ajv:{customOptions:{removeAdditional:false}}});
  const responseExamples = new Map();
  await app.register(swagger, {openapi:{openapi:'3.0.3',info:{title:'Personal Investment Dashboard - contract didactic',version:'1.0.0',description:'Gurău Maxim. Rutele de business sunt stub-uri: după validare răspund 501. Nu există DB, autentificare reală sau benchmark.'},servers:[{url:'https://api.dashboard.example'}],components:{securitySchemes:{bearerAuth:{type:'http',scheme:'bearer',bearerFormat:'JWT'}}}},
    refResolver:{buildLocalReference(json,base,fragment,i){return json.$id || `schema${i}`;}},
    transformObject:({openapiObject})=>{
      // Metadata lives in source; plugin generates paths/schemas/security.
      for(const path of Object.values(openapiObject.paths)) for(const op of Object.values(path)) {
        for(const [status,response] of Object.entries(op.responses || {})) {
          const examplesMeta=responseExamples.get(op.operationId)?.[status]?.['x-examples'];
          if(examplesMeta && response.content?.['application/json']) response.content['application/json'].examples=examplesMeta;
          delete response['x-examples'];
          for(const media of Object.values(response.content || {})) {
            if(media.schema?.['x-examples']) {media.examples=media.schema['x-examples'];delete media.schema['x-examples'];}
          }
        }
      }
      return openapiObject;
    }
  });
  for(const [name,schema] of Object.entries(schemas)) app.addSchema({$id:name,...schema});
  if(docs) await app.register(swaggerUI,{routePrefix:'/docs',uiConfig:{docExpansion:'list'}});
  app.setErrorHandler((err,request,reply)=>reply.code(err.validation || err.statusCode===400 ? 400 : 500).send({error:{code:err.validation||err.statusCode===400?'invalid_request':'internal_error',message:err.validation||err.statusCode===400?'Parametrii sau JSON-ul cererii sunt invalizi.':'Eroare internă.'}}));
  async function authenticate(request,reply){
    const match=/^Bearer (\S+)$/.exec(request.headers.authorization || '');
    const identity=match && await verifyToken(match[1]);
    if(!identity?.sub) return reply.code(401).send({error:{code:'authentication_required',message:'Este necesar un token valid.'}});
    request.identity=identity; // Identity is external, never supplied in request body.
  }
  const stub=async(request,reply)=>reply.code(501).send({error:{code:'not_implemented',message:'Contract didactic; logica de business nu este implementată.'}});
  function route(method,url,operationId,summary,schema){responseExamples.set(operationId,schema.response);app.route({method,url,onRequest:authenticate,schema:{operationId,summary,tags:[url.includes('watchlist')?'Watchlist privat':'Date de piață'],security:[{bearerAuth:[]}],...schema},handler:stub});}
  route('GET','/v1/stocks','listStocks','Overview, filtrare și căutare publică',{
    querystring:obj({q:str('Opțional; trim, lowercase, căutare după nume sau simbol',{minLength:2,maxLength:64}),exchange:str('Filtru piață',{enum:['NASDAQ','NYSE']}),instrumentType:{type:'string',enum:['common_stock'],default:'common_stock'},active:{type:'boolean',default:true},sort:{type:'string',enum:['symbol_asc'],default:'symbol_asc'},page,size},[]),
    response:{200:success('StockList',{filtered:examples.stocks,empty:examples.empty}),...errorResponses([400,401,429,501,503])}
  });
  route('GET','/v1/stocks/trending','listTrending','Clasament după volumul ultimei zile complete',{
    querystring:obj({page,size},[]),response:{200:success('TrendingList',{ranked:examples.trending,empty:{...examples.trending,items:[],total:0}}),...errorResponses([400,401,429,501,503])}
  });
  route('GET','/v1/stocks/:stockId','getStock','Detalii ale instrumentului',{
    params:pathParams,response:{200:success('Stock',{stock:stockExample}),...errorResponses([400,401,404,429,501,503])}
  });
  route('GET','/v1/stocks/:stockId/price','getPrice','Ultimul preț acceptat și actualitatea sa',{
    params:pathParams,response:{200:success('Price',{accepted:examples.price,delayed:{...examples.price,providerTs:'2026-12-01T14:10:00Z',freshness:'delayed'},unavailable:examples.unavailable}),...errorResponses([400,401,404,429,501,503])}
  });
  route('GET','/v1/stocks/:stockId/history','getHistory','Istoric zilnic derivat din barele de 15 minute',{
    params:pathParams,querystring:obj({from:str('Inclusiv, maximum 366 zile până la to',{format:'date'}),to:str('Inclusiv, nu în viitor',{format:'date'}),interval:{type:'string',enum:['1d'],default:'1d'},page,size},['from','to']),
    response:{200:success('History',{daily:examples.history,empty:{...examples.history,items:[],total:0}}),...errorResponses([400,401,404,429,501,503])}
  });
  route('GET','/v1/me/watchlist','getWatchlist','Lista privată a identității autentificate',{
    querystring:obj({page,size},[]),response:{200:success('Watchlist',{list:examples.watchlist,empty:{...examples.watchlist,items:[],total:0}}),...errorResponses([400,401,429,501,503])}
  });
  route('POST','/v1/me/watchlist/items','addWatchlistItem','Adaugă un instrument activ; repetarea nu creează duplicate',{
    body:ref('AddWatchlistItem'),response:{201:{...success('WatchlistItem',{created:examples.member}),headers:{Location:{type:'string',description:'/v1/me/watchlist/items/stk_aapl'}}},200:success('WatchlistItem',{alreadyPresent:examples.member},'Elementul exista deja; addedAt nu se schimbă'),...errorResponses([400,401,404,409,429,501,503])}
  });
  route('DELETE','/v1/me/watchlist/items/:stockId','removeWatchlistItem','Elimină numai din lista proprie; absent înseamnă tot succes',{
    params:pathParams,response:{204:{type:'null',description:'Fără corp; element eliminat sau deja absent'},...errorResponses([400,401,429,501,503])}
  });
  app.addHook('preValidation',async(request,reply)=>{
    if(request.routeOptions.url==='/v1/stocks' && typeof request.query.q==='string') request.query.q=request.query.q.trim().toLowerCase();
  });
  app.addHook('preHandler',async(request,reply)=>{
    if(request.routeOptions.url?.endsWith('/history')){
      const {from,to}=request.query;
      const delta=Date.parse(to)-Date.parse(from);
      if(delta<0 || delta>365*86400000 || to>new Date().toISOString().slice(0,10)) return reply.code(400).send(examples.error);
    }
  });
  await app.ready();
  return app;
}
