const canvas=document.getElementById('game'),ctx=canvas.getContext('2d');
const scoreEl=document.getElementById('score'),birdsEl=document.getElementById('birds');
let W,H,dpr,scale,groundY,last=0,score=0,level=0,paused=false,gameOver=false,dragging=false,won=false;
const sling={x:145,y:0};
let bird=null,birds=[],blocks=[],pigs=[],particles=[],clouds=[],trajectory=[];

const levels=[
 {birds:3,pigs:[{x:.78,y:.72,s:1},{x:.84,y:.72,s:1}],blocks:[{x:.72,y:.82,w:18,h:95,v:0},{x:.80,y:.82,w:18,h:95,v:0},{x:.76,y:.65,w:120,h:16,v:0},{x:.82,y:.75,w:16,h:55,v:0}]},
 {birds:4,pigs:[{x:.68,y:.78,s:1},{x:.82,y:.72,s:1},{x:.88,y:.82,s:1}],blocks:[{x:.64,y:.84,w:14,h:85,v:0},{x:.72,y:.84,w:14,h:85,v:0},{x:.68,y:.68,w:115,h:15,v:0},{x:.78,y:.84,w:15,h:68,v:0},{x:.86,y:.84,w:15,h:68,v:0},{x:.82,y:.68,w:120,h:15,v:0}]},
 {birds:4,pigs:[{x:.75,y:.69,s:1},{x:.88,y:.78,s:1},{x:.70,y:.84,s:1}],blocks:[{x:.63,y:.84,w:16,h:90,v:0},{x:.72,y:.84,w:16,h:90,v:0},{x:.67,y:.66,w:130,h:16,v:0},{x:.78,y:.84,w:16,h:90,v:0},{x:.87,y:.84,w:16,h:90,v:0},{x:.83,y:.66,w:120,h:16,v:0},{x:.74,y:.56,w:130,h:14,v:0}]}
];

function resize(){dpr=Math.min(window.devicePixelRatio||1,2);W=innerWidth;H=innerHeight;canvas.width=W*dpr;canvas.height=H*dpr;canvas.style.width=W+'px';canvas.style.height=H+'px';ctx.setTransform(dpr,0,0,dpr,0,0);scale=Math.min(W/1000,H/620);sling.x=Math.max(100,170*scale);sling.y=groundY;groundY=H*.82;sling.y=groundY-18*scale;}
window.addEventListener('resize',()=>{resize();setupLevel(false)});

function setupLevel(resetScore=true){if(resetScore)score=0;paused=false;gameOver=false;won=false;particles=[];trajectory=[];blocks=[];pigs=[];
 const data=levels[level];
 for(const b of data.blocks)blocks.push({x:b.x*W,y:H-b.y*(H-groundY),w:b.w*scale,h:b.h*scale,vx:0,vy:0,r:b.r||0,vr:0,health:b.health||100,kind:b.v?0:1});
 // use fixed proportions for readable structures
 blocks=[];
 const bx0=W<700?W*.58:W*.68, gap=W<700?28*scale:42*scale, floor=groundY;
 for(const b of data.blocks){
   let x=b.x*W,y=floor-b.h*scale/2-6;
   // blocks' y is derived from the level data's y ratio, with world y
   y=groundY-b.y*(groundY)*.0-b.h*scale/2;
   // cleaner: interpret y relative to ground
   y=groundY-b.h*scale-((1-b.y)*groundY*0.72);
   blocks.push({x,y,w:b.w*scale,h:b.h*scale,vx:0,vy:0,r:0,vr:0,health:100,kind:b.w>b.h?0:1});
 }
 pigs=[];for(const p of data.pigs)pigs.push({x:p.x*W,y:groundY-35*scale,s:p.s*scale,alive:true,hit:0,vx:0,vy:0});
 birds=[];for(let i=0;i<data.birds;i++)birds.push({x:0,y:0,ready:i===0,used:i>0});
 bird={x:sling.x,y:sling.y,vx:0,vy:0,r:18*scale,stuck:true,ready:true};
 updateHUD();hidePanels();
}

function updateHUD(){scoreEl.textContent=score.toLocaleString();birdsEl.innerHTML='';const remain=(birds.length+ (bird&&!bird.used?1:0));for(let i=0;i<remain;i++){if(i<levels[level].birds)birdsEl.insertAdjacentHTML('beforeend','<i class="bird-icon"></i>')}}

function hidePanels(){document.getElementById('pausePanel').classList.add('hidden');document.getElementById('resultPanel').classList.add('hidden')}

function pointer(e){const r=canvas.getBoundingRect();const p=e.touches?e.touches[0]:e;return{x:p.clientX-r.left,y:p.clientY-r.top}}
canvas.addEventListener('pointerdown',e=>{if(paused||gameOver)return;const p=pointer(e);if(bird&&bird.stuck&&Math.hypot(p.x-bird.x,p.y-bird.y)<55){dragging=true;canvas.setPointerCapture(e.pointerId)}});
canvas.addEventListener('pointermove',e=>{if(!dragging)return;const p=pointer(e);const dx=p.x-sling.x,dy=p.y-sling.y;const dist=Math.hypot(dx,dy);const lim=115*scale;const f=Math.min(dist,lim)/Math.max(dist,1);bird.x=sling.x+dx*f;bird.y=sling.y+dy*f});
canvas.addEventListener('pointerup',()=>{if(!dragging)return;dragging=false;const dx=sling.x-bird.x,dy=sling.y-bird.y;if(Math.hypot(dx,dy)>12){bird.vx=dx*5.1;bird.vy=dy*5.1;bird.stuck=false;bird.ready=false;bird.used=true;trajectory=[]}});

function newBird(){if(pigs.every(p=>!p.alive)){finish(true);return}if(birds.length===0){setTimeout(()=>finish(pigs.every(p=>!p.alive)),900);return}
 birds.shift();if(birds.length>=0){bird={x:sling.x,y:sling.y,vx:0,vy:0,r:18*scale,stuck:true,ready:true,used:false};updateHUD()}}

function physics(dt){if(paused||gameOver)return;
 if(bird&&!bird.stuck){bird.vy+=520*scale*dt;bird.x+=bird.vx*dt;bird.y+=bird.vy*dt;bird.vx*=.998;
  if(bird.y+bird.r>groundY){bird.y=groundY-bird.r;bird.vy=-bird.vy*.28;bird.vx*=.72;if(Math.abs(bird.vy)<45)bird.vy=0}
  if(Math.abs(bird.vx)<8&&bird.y>groundY-bird.r-5)setTimeout(()=>{if(bird&&!bird.stuck&&Math.abs(bird.vx)<10)bird.stuck='rest'},220);
  for(const b of blocks){if(!collideBirdBlock(bird,b))continue;const cx=b.x+b.w/2,cy=b.y+b.h/2;const dx=bird.x-cx,dy=bird.y-cy;const imp=Math.hypot(bird.vx,bird.vy);b.vx+=(bird.vx*.28);b.vy+=(bird.vy*.18);b.health-=imp*.12;bird.vx*=-.32;bird.vy*=-.25;if(imp>180){score+=100;spark(bird.x,bird.y);updateHUD()}}
  for(const p of pigs)if(p.alive&&Math.hypot(bird.x-p.x,bird.y-p.y)<bird.r+p.s*.48){p.alive=false;score+=5000;spark(p.x,p.y,'green');updateHUD()}
 }
 if(bird&&bird.stuck==='rest')newBird();
 for(const b of blocks){const cx=b.x+b.w/2,cy=b.y+b.h/2;if(b.y+b.h<groundY){b.vy+=700*dt;b.y+=b.vy*dt;b.x+=b.vx*dt;b.vx*=.995;if(b.y+b.h>groundY){b.y=groundY-b.h;b.vy=-b.vy*.2;b.vx*=.65}}else b.vx*=.9;if(b.health<=0&&!b.broken){b.broken=true;score+=750;spark(cx,cy,'wood');updateHUD()}}
 blocks=blocks.filter(b=>!b.broken);
 for(const p of pigs){if(!p.alive)continue;p.vy=(p.vy||0)+700*dt;p.y+=p.vy*dt;if(p.y+p.s*.48>groundY){p.y=groundY-p.s*.48;p.vy=-p.vy*.12}for(const b of blocks){if(Math.hypot(p.x-(b.x+b.w/2),p.y-(b.y+b.h/2))<p.s*.55+Math.max(b.w,b.h)*.25&&b.vx*b.vx+b.vy*b.vy>3000){p.alive=false;score+=5000;spark(p.x,p.y,'green');updateHUD()}}}
 for(const x of particles){x.vy+=700*dt;x.x+=x.vx*dt;x.y+=x.vy*dt;x.life-=dt}
 particles=particles.filter(x=>x.life>0);
}

function collideBirdBlock(bird,b){const cx=Math.max(b.x,Math.min(bird.x,b.x+b.w)),cy=Math.max(b.y,Math.min(bird.y,b.y+b.h));return Math.hypot(bird.x-cx,bird.y-cy)<bird.r}
function spark(x,y,type='wood'){for(let i=0;i<18;i++){const a=Math.random()*Math.PI*2,s=80+Math.random()*260;particles.push({x,y,vx:Math.cos(a)*s,vy:Math.sin(a)*s-40,life:.5+Math.random(),size:3+Math.random()*7,type})}}

function draw(){ctx.clearRect(0,0,W,H);drawSky();drawGround();drawClouds();drawSlingshot(false);drawTrajectory();for(const b of blocks)drawBlock(b);for(const p of pigs)if(p.alive)drawPig(p);if(bird&&!bird.stuck)drawBird(bird);else if(bird)drawBird(bird);drawSlingshot(true);for(const x of particles)drawParticle(x)}

function drawSky(){const g=ctx.createLinearGradient(0,0,0,H*.8);g.addColorStop(0,'#49b5ed');g.addColorStop(.7,'#b4edff');g.addColorStop(1,'#eff9cf');ctx.fillStyle=g;ctx.fillRect(0,0,W,H)}
function drawClouds(){if(!clouds.length){for(let i=0;i<7;i++)clouds.push({x:(i*220+80)% (W+300)-100,y:60+(i%3)*62,s:.7+Math.random()*.55})}for(const c of clouds){c.x+=.05;if(c.x>W+100)c.x=-180;ctx.globalAlpha=.82;ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(c.x,c.y,28*c.s,0,7);ctx.arc(c.x+28*c.s,c.y-10*c.s,35*c.s,0,7);ctx.arc(c.x+65*c.s,c.y,24*c.s,0,7);ctx.fill()}ctx.globalAlpha=1}
function drawGround(){ctx.fillStyle='#55a943';ctx.fillRect(0,groundY,W,H-groundY);ctx.fillStyle='#75c34d';ctx.fillRect(0,groundY,W,18);ctx.fillStyle='#438b36';for(let x=-20;x<W;x+=38){ctx.beginPath();ctx.moveTo(x,groundY+18);ctx.lineTo(x+10,groundY+18);ctx.lineTo(x+22,groundY+4);ctx.lineTo(x+34,groundY+18);ctx.fill()}}
function drawSlingshot(front){ctx.save();ctx.translate(sling.x,sling.y);ctx.lineCap='round';if(!front){ctx.strokeStyle='#4a2a1a';ctx.lineWidth=14*scale;ctx.beginPath();ctx.moveTo(-20*scale,-4*scale);ctx.lineTo(-28*scale,-78*scale);ctx.stroke()}else{ctx.fillStyle='#704322';ctx.beginPath();ctx.moveTo(-34*scale,-5*scale);ctx.lineTo(-12*scale,-5*scale);ctx.lineTo(-18*scale,35*scale);ctx.closePath();ctx.fill();ctx.strokeStyle='#4a2a1a';ctx.lineWidth=14*scale;ctx.beginPath();ctx.moveTo(8*scale,-4*scale);ctx.lineTo(18*scale,-78*scale);ctx.stroke();ctx.strokeStyle='#2f1b12';ctx.lineWidth=7*scale;ctx.beginPath();ctx.moveTo(-23*scale,-65*scale);ctx.lineTo(bird?.x-sling.x||0,bird?.y-sling.y||0);ctx.moveTo(13*scale,-65*scale);ctx.lineTo(bird?.x-sling.x||0,bird?.y-sling.y||0);ctx.stroke()}ctx.restore()}
function drawTrajectory(){if(!dragging)return;let vx=(sling.x-bird.x)*5.1,vy=(sling.y-bird.y)*5.1,x=bird.x,y=bird.y;for(let i=1;i<16;i++){x+=vx*(.07);y+=vy*(.07);vy+=520*scale*.07;if(i%2===0){ctx.globalAlpha=1-i/20;ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x,y,5*scale,0,7);ctx.fill()}}ctx.globalAlpha=1}
function drawBird(b){ctx.save();ctx.translate(b.x,b.y);ctx.fillStyle='#e83c32';ctx.strokeStyle='#80271d';ctx.lineWidth=3*scale;ctx.beginPath();ctx.arc(0,0,b.r,0,7);ctx.fill();ctx.stroke();ctx.fillStyle='#f2efbd';ctx.beginPath();ctx.ellipse(7*scale,-1*scale,7*scale,9*scale,0,0,7);ctx.fill();ctx.fillStyle='#171718';ctx.beginPath();ctx.arc(9*scale,-4*scale,2*scale,0,7);ctx.fill();ctx.fillStyle='#f2cb3c';ctx.beginPath();ctx.moveTo(14*scale,-2*scale);ctx.lineTo(31*scale,4*scale);ctx.lineTo(14*scale,9*scale);ctx.closePath();ctx.fill();ctx.strokeStyle='#59201a';ctx.lineWidth=3*scale;ctx.beginPath();ctx.moveTo(-10*scale,-12*scale);ctx.lineTo(-1*scale,-3*scale);ctx.moveTo(10*scale,-12*scale);ctx.lineTo(3*scale,-3*scale);ctx.stroke();ctx.restore()}
function drawPig(p){ctx.save();ctx.translate(p.x,p.y);ctx.scale(p.s/35,p.s/35);ctx.fillStyle='#78b92e';ctx.strokeStyle='#4e7e1e';ctx.lineWidth=4;ctx.beginPath();ctx.arc(0,0,34,0,7);ctx.fill();ctx.stroke();ctx.fillStyle='#98cf53';ctx.beginPath();ctx.ellipse(-20,-20,10,13,-.5,0,7);ctx.ellipse(20,-20,10,13,.5,0,7);ctx.fill();ctx.stroke();ctx.fillStyle='#b9e66a';ctx.beginPath();ctx.ellipse(0,7,17,12,0,0,7);ctx.fill();ctx.stroke();ctx.fillStyle='#263b1b';ctx.beginPath();ctx.arc(-7,5,3,0,7);ctx.arc(7,5,3,0,7);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(-13,-10);ctx.lineTo(-3,-6);ctx.moveTo(13,-10);ctx.lineTo(3,-6);ctx.stroke();ctx.restore()}
function drawBlock(b){ctx.save();ctx.translate(b.x+b.w/2,b.y+b.h/2);ctx.rotate(b.r);ctx.fillStyle=b.kind?'#d59650':'#e4b16a';ctx.strokeStyle='#70451f';ctx.lineWidth=3*scale;ctx.fillRect(-b.w/2,-b.h/2,b.w,b.h);ctx.strokeRect(-b.w/2,-b.h/2,b.w,b.h);ctx.strokeStyle='rgba(255,255,255,.35)';ctx.beginPath();ctx.moveTo(-b.w/2+5,-b.h/2+5);ctx.lineTo(b.w/2-5,-b.h/2+5);ctx.stroke();ctx.restore()}
function drawParticle(x){ctx.globalAlpha=Math.min(1,x.life);ctx.fillStyle=x.type==='green'?'#78b92e':x.type==='wood'?'#d4a15d':'#f7df61';ctx.beginPath();ctx.arc(x.x,x.y,x.size,0,7);ctx.fill();ctx.globalAlpha=1}

function finish(win){if(gameOver)return;gameOver=true;won=win;score+=win?pigs.length===0?5000:0:0;const remaining=bird&&!bird.stuck?0:birds.length;const starCount=win?(remaining>=2?3:remaining>=1?2:1):0;document.getElementById('resultTitle').textContent=win?'LEVEL CLEAR!':'TRY AGAIN';document.getElementById('resultScore').textContent=score.toLocaleString();document.querySelectorAll('#stars span').forEach((x,i)=>x.classList.toggle('lit',i<starCount));document.getElementById('resultPig').textContent=win?'•ᴗ•':'•︵•';document.getElementById('nextBtn').style.display=win?'block':'none';document.getElementById('resultPanel').classList.remove('hidden')}

function frame(t){const dt=Math.min((t-last)/1000,.025||0);last=t;physics(dt);draw();requestAnimationFrame(frame)}

window.addEventListener('keydown',e=>{if(e.key==='Escape')togglePause()});
function togglePause(){paused=!paused;document.getElementById('pausePanel').classList.toggle('hidden',!paused)}
document.getElementById('pauseBtn').onclick=togglePause;document.getElementById('resumeBtn').onclick=togglePause;document.getElementById('backBtn').onclick=()=>setupLevel(true);document.getElementById('restartBtn').onclick=()=>setupLevel(true);document.getElementById('againBtn').onclick=()=>setupLevel(true);document.getElementById('nextBtn').onclick=()=>{level=(level+1)%levels.length;document.getElementById('levelName').textContent='LEVEL '+(level+1);setupLevel(false)};

resize();setupLevel(true);document.getElementById('toast').classList.remove('hidden');requestAnimationFrame(frame);
