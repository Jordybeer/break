import assert from 'node:assert/strict';
import test from 'node:test';
import {BlobPreconditionFailedError} from '@vercel/blob';
import {privateDeviceStore} from '../server/push-runtime.js';
import type {Device} from '../server/push-service.js';

const key='synthetic-key', version='"stored-version"', auth={token:'synthetic'};
const record:Device={
 secretHash:'fixture',
 subscription:{endpoint:'https://fcm.googleapis.com/fcm/send/fixture',keys:{auth:'example',p256dh:'example'}},
 revision:1,jobs:[],claimed:[],lastTestAt:null,
};

function mockedStore(header:(headers?:HeadersInit)=>string){
 let updates=0;
 const store=privateDeviceStore(auth,{
  async get(pathname,options){
   assert.equal(options.useCache,false);
   const response=Response.json(record);
   const url='https://example.invalid/'+pathname;
   return {statusCode:200,stream:response.body!,headers:response.headers,blob:{
    pathname,url,downloadUrl:url,uploadedAt:new Date(),contentType:'application/json',
    contentDisposition:'inline',cacheControl:'private',size:1024,etag:header(options.headers),
   }};
  },
  async put(pathname,_body,options){
   updates++;
   if(options.ifMatch!==version)throw new BlobPreconditionFailedError();
   const url='https://example.invalid/'+pathname;
   return {url,downloadUrl:url,pathname,contentType:'application/json',contentDisposition:'inline',etag:version};
  },
  async del(){updates++},
 });
 return {store,writes:()=>updates};
}

test('reads the uncompressed blob version for a conditional write on an existing device',async()=>{
 const {store,writes}=mockedStore(headers=>new Headers(headers).get('accept-encoding')==='identity'?version:'W/'+version);
 const current=await store.get(key);
 assert.ok(current);
 assert.equal(await store.set(key,{...current.value,revision:2},current.version),true);
 assert.equal(writes(),1);
});

test('rejects a missing or weak read version and never writes an existing record unconditionally',async()=>{
 let etag='W/'+version;
 const {store,writes}=mockedStore(()=>etag);
 await assert.rejects(store.get(key),/registration_version/);
 etag='';
 await assert.rejects(store.get(key),/registration_version/);
 await assert.rejects(store.set(key,record,''),/registration_version/);
 await assert.rejects(store.remove(key,''),/registration_version/);
 assert.equal(writes(),0);
});
