export async function touchChecks({run,check,wait,shot,send,view}) {
  await check('desktop controls initially absent',"!document.querySelector('#touchPad') || document.querySelector('#touchPad').hidden");
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  const size=async(width,height)=>{
    await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1});
    await wait(300);
  };
  const rect=sel=>run(`(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  const touch=async(type,...points)=>{
    await send('Input.dispatchTouchEvent',{type,touchPoints:points.map(({x,y},i)=>({x,y,id:i+1}))});
  };
  const tap=async(sel)=>{
    await touch('touchStart',await rect(sel));await wait(65);await touch('touchEnd');await wait(230);
  };
  await size(390,844);
  await run("travel('大厅')");
  await wait(250);
  await check('stick visible on touch screen',"!document.querySelector('#touchPad').hidden");
  await shot('touch-hall');
  const center=await rect('#touchStick');
  await run('window.startZ=kid.z;destination={x:1,z:kid.z}');
  await touch('touchStart',center);await wait(100);
  await check('dead zone stops click walking','!destination && !touchPad.held("KeyW")');
  const up={x:center.x,y:center.y-42};
  await touch('touchMove',up);await wait(350);
  await check('stick walks forward','touchPad.held("KeyW") && kid.z<startZ-.12');
  await touch('touchMove',{x:center.x+28,y:center.y-34});await wait(90);
  await check('stick diagonal','touchPad.held("KeyW") && touchPad.held("KeyD")');
  await touch('touchCancel');await wait(110);
  await check('cancel resets all input',"!['KeyW','KeyS','KeyA','KeyD'].some(touchPad.held)");
  await tap('#touchView');await check('touch view toggle','firstPerson');
  await touch('touchStart',center);await touch('touchMove',up);
  const look={x:200,y:285};
  await run('window.beforeFace=kid.face');
  await touch('touchStart',up,look);await touch('touchMove',up,{x:274,y:285});await wait(180);
  await check('two fingers steer and walk','touchPad.held("KeyW") && Math.abs(kid.face-beforeFace)>.15');
  await touch('touchCancel');await wait(170);
  await tap('#touchView');
  await run("kid.x=5.8;kid.z=-17;kid.face=Math.PI/2");
  await wait(200);
  await check('door has priority',"document.querySelector('#touchAction').textContent",'开门');
  await tap('#touchAction');await wait(590);
  await check('door opens from touch','nearbyDoor().open && nearbyDoor().angle>1.5');
  await tap('#touchAction');await wait(570);
  await check('touch closes door','nearbyDoor().angle===0');
  await run("travel('音乐室')");
  await wait(240);
  await check('piano action label',"document.querySelector('#touchAction').textContent",'弹琴');
  await tap('#touchAction');
  await check('modal hides controls',"desk.open && document.querySelector('#touchPad').hidden");
  await run('desk.close()');await wait(230);
  await size(844,390);
  await shot('touch-wide');
  await check('landscape action and view hit targets clear',`['#touchStick','#touchAction','#touchView','#lobbyButton','#homeButton','#savesButton'].every(s=>{
    const el=document.querySelector(s),r=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
  })`);
  await tap('#savesButton');
  await check('menu hides joystick',"menuOpen && document.querySelector('#touchPad').hidden");
  await run('closeMenu()');
  await send('Emulation.setTouchEmulationEnabled',{enabled:false});
  await view();
  await check('desktop restored',"document.querySelector('#touchPad').hidden && !document.body.classList.contains('touchActive')");
}
