const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {Twitch} = require('../core/twitch.cjs');

// Register only the user token, never an app access token.
function fixture(t) {
	const auth = new EventEmitter();
	auth.saved = {user:{id:'10', login:'owner'}};
	const store = {meta:(_, fallback)=>fallback, log:()=>{}};
	const twitch = new Twitch({auth, store, test:true});
	t.after(()=>twitch.dispose());
	return twitch;
}

test('Global emotes: use the broadcaster token and preserve exact Twitch codes', async t=>{
	const twitch = fixture(t);
	const {ApiClient} = await import('@twurple/api');
	const {RefreshingAuthProvider} = await import('@twurple/auth');
	const provider = new RefreshingAuthProvider({clientId:'offline-test'});
	provider.addUser('10', {accessToken:'fake-user', refreshToken:'fake-refresh', scope:[], expiresIn:3600, obtainmentTimestamp:Date.now()}, ['default']);
	provider.getAppAccessToken = async()=>{throw Error('No app token');};
	const api = twitch.api = new ApiClient({authProvider:provider});
	const real = [{id:'25', name:'Kappa'}, {id:'emotesv2_a7', name:'bleedPurple'}, {id:'49', name:'<3'}];
	const data = [...real, {id:'../file', name:'unsafe'}, {id:'9',name:'two words'}, {id:'42',name:'{user}'}];
	const calls = [];
	api._rateLimiter.request = async request=>{
		calls.push([request.options.url,request.accessToken]);
		return new Response(JSON.stringify({data}), {headers:{'Content-Type':'application/json'}});
	};
	assert.deepEqual(await twitch.globalEmotes(), real);
	assert.deepEqual(calls, [['chat/emotes/global','fake-user']]);
	assert.deepEqual(twitch.queue, []);
});

test('Global emotes: signed out, unavailable API and late result after disconnect', async t=>{
	const twitch = fixture(t);
	assert.deepEqual(await twitch.globalEmotes(), []);
	twitch.api = {asUser:async()=>{throw Error('network');}};
	assert.deepEqual(await twitch.globalEmotes(), []);
	twitch.api = {asUser:async()=>[{id:'25', name:'Kappa'}]};
	const pending = twitch.globalEmotes();
	twitch.stop();
	assert.deepEqual(await pending, []);
});
