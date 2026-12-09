import {drawPet} from './art.js'
export const moods = {
 idle:['Idle','Taking it all in.'], hatch:['Hatch','A tiny rustle. A brand-new friend.'],
 type:['Typing','Tap, tap. One thought at a time.'], write:['Writing','Making room for a better sentence.'],
 research:['Research','Following a promising little clue.'], read:['Reading','Saving this page for later.'],
 think:['Thinking','Give that thought a moment to ripen.'], check:['Fact-check','Checking the source one more time.'],
 sleep:['Sleeping','Dreaming in footnotes.'], party:['Celebrate','An article is ready. Happy little hops!'],
 confused:['Unsure','Hmm. This one needs another look.'], hello:['Hello','A little wave, just for you.']
}
const activities = {drafting:'type', revising:'write', researching:'research', reading:'read', reasoning:'think', verifying:'check', published:'party', uncertain:'confused', idle:'idle'}
export class B3Pet extends HTMLElement {
 #state='idle'; #frame; #start=0; #last=-1; #expiry; #seq=-1; #reaction; #visible=false; #base='idle'
 #media=matchMedia('(prefers-reduced-motion: reduce)')
 #observer=new IntersectionObserver(([entry])=>{this.#visible=entry.isIntersecting;this.#render()})
 constructor(){super();this.attachShadow({mode:'open'}).innerHTML='<style>:host([hidden]){display:none}:host{display:inline-block;width:96px;aspect-ratio:96/94}button,canvas{width:100%;height:100%;display:block}button{background:none;border:0;padding:0;cursor:pointer;touch-action:manipulation}button:focus-visible{outline:3px dashed #325746;border-radius:20%}canvas{image-rendering:pixelated}</style><button aria-label="Say hello to B3"><canvas aria-hidden="true"></canvas></button>'
 this.shadowRoot.querySelector('button').onclick=()=>this.react()}
 connectedCallback(){this.#observer.observe(this);this.#media.addEventListener('change',this.#render);document.addEventListener('visibilitychange',this.#render);this.#render()}
 disconnectedCallback(){this.#observer.disconnect();cancelAnimationFrame(this.#frame);clearTimeout(this.#expiry);clearTimeout(this.#reaction);this.#media.removeEventListener('change',this.#render);document.removeEventListener('visibilitychange',this.#render);this.#base=this.#state='idle';this.#seq=-1}
 static get observedAttributes(){return ['paused']}
 attributeChangedCallback(){this.#render()}
 get state(){return this.#state}
 #show(s){this.#state=s;this.#start=performance.now();this.#last=-1;this.#render();this.dispatchEvent(new CustomEvent('b3-change',{detail:{state:s},bubbles:true}))}
 play(s){if(!Object.hasOwn(moods,s))return false;clearTimeout(this.#reaction);clearTimeout(this.#expiry);this.#base=s;this.#show(s);return true}
 react(){clearTimeout(this.#reaction);this.#show('hello');this.#reaction=setTimeout(()=>this.#show(this.#base),1800)}
 reset(){this.#seq=-1;this.play('idle')}
 applyActivity(e){if(e?.version!==1||!Number.isSafeInteger(e.sequence)||e.sequence<=this.#seq||!Object.hasOwn(activities,e.kind)||!Number.isSafeInteger(e.expiresAt))return false
 this.#seq=e.sequence;const ms=e.expiresAt-Date.now()
 this.play(ms>0?activities[e.kind]:'idle');if(ms>0)this.#expiry=setTimeout(()=>this.play('idle'),Math.min(ms,30000));return true}
 #render=()=>{cancelAnimationFrame(this.#frame);const still=this.hasAttribute('paused')||this.#media.matches
 const t=still?2:(performance.now()-this.#start)/1000,frame=Math.floor(t*12)
 if(frame!==this.#last||still){drawPet(this.shadowRoot.querySelector('canvas'),this.#state,t);this.#last=frame}
 if(this.isConnected&&this.#visible&&!document.hidden&&!still)this.#frame=requestAnimationFrame(this.#render)}
}
if(!customElements.get('b3-pet'))customElements.define('b3-pet',B3Pet)
