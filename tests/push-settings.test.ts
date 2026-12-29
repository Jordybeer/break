import assert from 'node:assert/strict';
import test from 'node:test';
import {createElement, type ComponentProps} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {needsPushHomeScreen,WebPushSettings} from '../src/web-push';

type Push = ComponentProps<typeof WebPushSettings>['push'];
const noop = async () => {};

function settings(overrides: Partial<Push> = {}) {
 return renderToStaticMarkup(createElement(WebPushSettings, {push:{
  replacesLocal:false,enabled:false,removing:false,availability:'ready',feedback:'off',
  permissionDenied:false,busy:false,message:'',reconnecting:false,
  enable:noop,disable:noop,reconnect:noop,checkAvailability:noop,test:noop,retry:noop,...overrides,
 }}));
}

test('an iPhone browser tab explains installation instead of offering push actions', () => {
 const html=settings({availability:'home-screen'});
 assert.match(html,/Deel → Zet op beginscherm/);
 assert.match(html,/Open als webapp/);
 assert.match(html,/Instellingen → Meldingen/);
 assert.doesNotMatch(html,/<button/);
});

test('a standalone app without push support has a separate unavailable state', () => {
 const html=settings({availability:'unsupported'});
 assert.match(html,/Pushmeldingen zijn niet beschikbaar in deze app of browser/);
 assert.doesNotMatch(html,/Zet op beginscherm|<button/);
});

test('denied permission offers recovery without asking to subscribe again', () => {
 const html=settings({permissionDenied:true});
 assert.match(html,/Meldingen zijn geweigerd/);
 assert.match(html,/meldingsinstellingen/);
 assert.doesNotMatch(html,/<button/);
 const registered=settings({permissionDenied:true,enabled:true});
 assert.match(registered,/<button[^>]*disabled[^>]*>Testmelding sturen<\/button>/);
 assert.match(registered,/>Uitschakelen<\/button>/);
});

test('the test action appears once there is a push registration', () => {
 const inactive=settings();
 assert.match(inactive,/Pushmeldingen staan uit/);
 assert.match(inactive,/>Meldingen aanzetten<\/button>/);
 assert.doesNotMatch(inactive,/Testmelding sturen/);
 const registered=settings({enabled:true,feedback:'ready'});
 assert.match(registered,/Pushmeldingen staan aan/);
 assert.match(registered,/<button type="button" class="smallbtn">Testmelding sturen<\/button>/);
 assert.doesNotMatch(registered,/Meldingen aanzetten/);
});

test('shows a retry action for enabled push that could not be scheduled',()=>{
 const pending=settings({enabled:true,feedback:'pending'});
 assert.match(pending,/Meldingen worden opnieuw ingepland/);
 assert.match(pending,/>Opnieuw proberen<\/button>/);
 assert.doesNotMatch(settings({enabled:true,feedback:'ready'}),/>Opnieuw proberen<\/button>/);
});

test('desktop-mode iPad Safari gets the install guide while installed web apps can subscribe',()=>{
 assert.equal(needsPushHomeScreen({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X)',standalone:false},false),true);
 assert.equal(needsPushHomeScreen({userAgent:'Mozilla/5.0 (iPad)'},false),true);
 assert.equal(needsPushHomeScreen({userAgent:'Mozilla/5.0 (iPhone)',standalone:true},false),false);
 assert.equal(needsPushHomeScreen({userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X)'},false),false);
 assert.equal(needsPushHomeScreen({userAgent:'Mozilla/5.0 (Android)'},false),false);
 assert.match(settings({availability:'home-screen'}),/iPhone of iPad/);
});

test('distinguishes a server-disabled address and a temporary connection error from browser permissions',()=>{
 const disabled=settings({availability:'disabled'});
 assert.match(disabled,/niet ingesteld voor dit adres/);
 assert.doesNotMatch(disabled,/Meldingen aanzetten|Meldingen zijn geweigerd/);
 const unavailable=settings({availability:'unavailable'});
 assert.match(unavailable,/Meldingen controleren lukt nu niet/);
 assert.match(unavailable,/>Controleer opnieuw<\/button>/);
});

test('reconnecting clears the old registration before asking for a second tap',()=>{
 const active=settings({enabled:true,feedback:'ready'});
 assert.match(active,/>Herkoppelen<\/button>/);
 const removing=settings({removing:true,reconnecting:true});
 assert.doesNotMatch(removing,/>Meldingen opnieuw koppelen<\/button>/);
 const off=settings({reconnecting:true});
 assert.match(off,/>Meldingen opnieuw koppelen<\/button>/);
 assert.doesNotMatch(off,/Testmelding sturen/);
 assert.doesNotMatch(settings({permissionDenied:true,enabled:true}),/>Herkoppelen<\/button>/);
});
