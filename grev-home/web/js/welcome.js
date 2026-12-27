// @ts-check
// The Linux kiosk navigates to the local agent once at launch. A page refresh,
// returning to the lock screen and waking the display should all be quiet.
export function welcomeTablet() {
  const nav = /** @type {PerformanceNavigationTiming} */ (performance.getEntriesByType('navigation')[0]);
  if (location.hostname !== '127.0.0.1' || !navigator.userAgent.includes('Linux') ||
      nav?.type !== 'navigate' || document.documentElement.classList.contains('reduce-motion') ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const intro = document.createElement('dialog');
  intro.id = 'welcome';
  intro.setAttribute('aria-label', 'Welcome to Grev Home. Tap to skip.');
  intro.innerHTML = `
    <div class="village">${village()}</div>
    <div class="home-mark">${wordmark()}</div>
    <div class="studio"><img alt="GrevCo" src="assets/grevco.jpeg"></div>`;
  const music = new Audio('assets/welcome-home.mp3');
  music.volume = 0.52;
  document.body.append(intro);
  intro.showModal();
  const cue = setTimeout(() => music.play().catch(() => {}), 1350);
  // Always release the screen, including if audio or animation is unavailable.
  const end = setTimeout(finish, 10400);
  function finish() {
    clearTimeout(cue);
    clearTimeout(end);
    music.pause();
    intro.close();
    intro.remove();
    window.removeEventListener('pagehide', finish);
  }
  intro.onclick = finish;
  intro.oncancel = finish;
  window.addEventListener('pagehide', finish);
}

// Cuts follow the sloping edges of the 433 x 240 wordmark. Swap the
// assembled letters for the original before zooming to avoid hairline gaps.
function wordmark() {
  const cuts = [[0,0], [144,125], [156,150], [178,192], [227,227],
    [282,282], [321,321], [378,378], [433,433]];
  const image = 'assets/grev-home-wordmark.png';
  const letters = cuts.slice(1).map(([top,bottom], i) => {
    const [left, base] = cuts[i];
    const edge = x => x / 433 * 100 + '%';
    const clip = `polygon(${edge(left)} 0,${edge(top)} 0,${edge(bottom)} 100%,${edge(base)} 100%)`;
    return `<img alt="" src="${image}" style="clip-path:${clip};
      transform-origin:${edge((left + top) / 2)} 55%; --dx:${(i - 3.5) * 29}%;
      --dy:${i % 2 ? -116 : 144}%; --tilt:${i % 2 ? 48 : -56}deg;
      animation-delay:${1.1 + i * .215}s, 3.46s">`;
  });
  return letters.join('') + `<img alt="Grev Home" src="${image}">`;
}

// All positions are relative to the feet, so the children can hop into place
// on the same ground line as the adults.
function person(x, y, size, delay, skin, hair, shirt, style) {
  const side = x < 480 ? -1 : 1;
  return `<g transform="translate(${x} ${y}) scale(${size})">
    <g class="walk" style="--start:${delay}s; --from:${side * (size < 1 ? 390 : 220)}px">
      <ellipse rx="40" ry="7" fill="#133763" opacity=".32"/>
      <g class="bounce">
      ${[-1, 1].map(dir => `<g transform="scale(${dir} 1)">
        <g class="step${style === 'quiff' && dir === -1 ? ' kick' : ''}" style="--lift:${dir === side ? -10 : 0}px; --land:${dir === side ? 0 : -10}px">
          <path d="M14 -48V-9h6" fill="none" stroke="#303769" stroke-width="19" stroke-linecap="round"/>
          <path d="M12 -6h18" stroke="#fff2da" stroke-width="11" stroke-linecap="round"/>
        </g>
        <g class="${dir === side ? 'wave' : ''}">
          <path d="M22 -84Q40 -70 42 -48" stroke="${shirt}" stroke-width="18" fill="none" stroke-linecap="round"/>
          <circle cx="42" cy="-44" r="9" fill="${skin}"/>
        </g>
      </g>`).join('')}
      ${style === 'bun' ? `<rect x="-43" y="-166" width="86" height="94" rx="40" fill="${hair}"/>
        <circle cx="20" cy="-168" r="23" fill="${hair}"/>` : ''}
      <rect x="-32" y="-99" width="64" height="65" rx="22" fill="${shirt}"/>
      <use href="#welcome-heart" transform="translate(0 -63) scale(.5)" fill="#fff7de"/>
      <g fill="${skin}">
        <circle cx="-38" cy="-123" r="10"/><circle cx="38" cy="-123" r="10"/>
        <rect x="-40" y="-162" width="80" height="75" rx="35"/>
      </g>
      <path fill="${hair}" d="M-41 -124Q-53 -174 2 -172Q48 -172 41 -124Q26 -132 19 -151Q5 -136 -31 -136L-41 -124"/>
      ${style === 'curls' ? [-31,-13,7,28].map((cx,i) => `<circle cx="${cx}" cy="${i===0||i===3?-148:-160}" r="17" fill="${hair}"/>`).join('') : ''}
      ${style === 'quiff' ? `<path fill="${hair}" d="M-40 -143Q-49 -168 -24 -181L-26 -170Q-8 -187 19 -185L9 -176Q40 -176 41 -144Z"/>` : ''}
      <g fill="#37223e"><ellipse cx="-16" cy="-122" rx="4.5" ry="6"/><ellipse cx="16" cy="-122" rx="4.5" ry="6"/></g>
      <path d="M-7 -110q7 8 14 0" stroke="#682f47" fill="none" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M-27 -112h6M21 -112h6" stroke="#f67778" opacity=".6" stroke-width="8" stroke-linecap="round"/>
    </g></g></g>`;
}

function garden() {
  return `<g class="grow" style="animation-delay:2.34s">
    ${[0,1].map(i => `<g transform="translate(${i ? 960 : 0} 0) scale(${i ? -1 : 1} 1)">
      <path d="M110 443H288" stroke="#ffdda1" stroke-width="11"/>
      ${[126,161,196,231,266].map(x => `<path fill="#fff1d1" d="M${x} 470v-51l10 -10 10 10v51z"/>`).join('')}
      <path fill="#227a77" d="M98 470q0 -34 31 -26q13 -36 46 -1q25 -8 32 27"/>
      ${[123,150,182].map((x,j)=>`<g transform="translate(${x} ${j===1?437:453})">
        <path d="M-5 0H5M0 -5V5" stroke="${j===1?'#ff8792':'#fff5db'}" stroke-width="8" stroke-linecap="round"/>
        <circle r="4" fill="#ffb520"/>
      </g>`).join('')}
    </g>`).join('')}
  </g>`;
}

function toys() {
  return `<g transform="translate(396 531)">
    <g class="football">
      <circle r="19" fill="#fffaf0" stroke="#303864" stroke-width="2"/>
      <g fill="#242d52">
        <path d="M0 -8L8 -2L5 7H-5L-8 -2Z"/>
        ${[0,72,144,216,288].map(a=>`<path transform="rotate(${a})" d="M-5 -18L-4 -14L0 -12L4 -14L5 -18Q0 -20 -5 -18M0 -13V-7" stroke="#242d52" stroke-width="1.6"/>`).join('')}
      </g>
    </g>
  </g>
  <g transform="translate(616 569)">
    <g class="rc-car">
      <ellipse cy="9" rx="48" ry="6" fill="#174e6c" opacity=".45"/>
      <path d="M28 -13L38 -48" stroke="#354169" stroke-width="3"/>
      <circle cx="38" cy="-48" r="5" fill="#ff5152"/>
      <path d="M-27 -15L-11 -32H17L29 -14" fill="#9ff2ff" stroke="#db3946" stroke-width="6"/>
      <path d="M6 -31V-12" stroke="#db3946" stroke-width="4"/>
      <rect x="-45" y="-18" width="87" height="19" rx="7" fill="#ff5347"/>
      <rect x="-46" y="-13" width="10" height="7" rx="3" fill="#ffed8d"/>
      <path d="M-10 -13H14L-8 -3H-15L0 -10Z" fill="#ffea62"/>
      ${[-26,25].map(x=>`<g transform="translate(${x} 0)">
        <circle r="12" fill="#202944"/><circle r="6" fill="#c3dcff"/>
        <path class="hub" stroke="#556786" stroke-width="3" d="M-5 0H5M0 -5V5"/>
      </g>`).join('')}
    </g>
  </g>`;
}

function village() {
  return `<svg viewBox="0 0 960 680" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="welcome-roof" x2="0" y2="1"><stop stop-color="#ffb36b"/><stop offset="1" stop-color="#f05469"/></linearGradient>
      <linearGradient id="welcome-grass" x2="0" y2="1"><stop stop-color="#8ee2ac"/><stop offset="1" stop-color="#239698"/></linearGradient>
      <path id="welcome-heart" d="M0 18C-38 -5 -12 -26 0 -11C12 -26 38 -5 0 18"/>
      <path id="welcome-star" d="M0 -13Q1 0 10 0Q1 0 0 13Q-1 0 -10 0Q-1 0 0 -13" fill="#fff8c4"/>
    </defs>
    ${[[110,330],[180,194],[335,80],[640,88],[823,250],[730,148],[238,280],[854,412],[394,123],[123,129]].map(([x,y],i) =>
      `<g transform="translate(${x} ${y})"><use href="#welcome-star" class="glint" style="animation-delay:-${i*.31}s"/></g>`).join('')}
    <path fill="#ffefb1" d="M264 113a44 44 0 1 0 60 57a46 46 0 0 1 -60 -57"/>
    <g class="grow" style="animation-delay:1.35s">
      <ellipse cx="480" cy="514" rx="368" ry="91" fill="url(#welcome-grass)"/>
      <ellipse cx="480" cy="478" rx="260" ry="35" fill="#247880" opacity=".45"/>
    </g>
    ${[212,745].map((x,i)=>`<g transform="translate(${x} 466) scale(${i?1:.77})">
      <g class="grow" style="animation-delay:${1.65+i*.28}s">
        <path d="M0 -218Q-23 -218 -69 -80Q-97 -10 0 -17Q97 -10 69 -80Q23 -218 0 -218" fill="#299e99"/>
        <path d="M0 -206Q-16 -206 -58 -89Q-67 -42 0 -49Q28 -90 0 -206" fill="#52cfaa"/>
        <path d="M0 0V-140M0 -75l-33 -32M0 -49l30 -31" fill="none" stroke="#275771" stroke-width="11" stroke-linecap="round"/>
      </g></g>`).join('')}
    <g class="grow" style="animation-delay:1.8s">
      <path d="M290 465V290L480 143L670 290V465Z" fill="#ffdaa0"/>
      <path d="M290 325V290L480 143L670 290V325L480 195Z" fill="#eea46e"/>
      <rect x="274" y="450" width="412" height="27" rx="10" fill="#be605e"/>
      <rect x="579" y="151" width="56" height="99" rx="6" fill="#c45361"/>
      <rect x="569" y="140" width="76" height="22" rx="6" fill="#ff9163"/>
    </g>
    <path class="roof" d="M258 297L480 120L702 297" fill="none" stroke="url(#welcome-roof)" stroke-linejoin="round" stroke-linecap="round" stroke-width="47"/>
    <g class="grow" style="animation-delay:2.46s">
      <path d="M428 450V355a52 52 0 0 1 104 0V450" fill="#347598" stroke="#fff2cb" stroke-width="11"/>
      <circle cx="507" cy="384" r="7" fill="#ffdb76"/>
      <circle cx="480" cy="241" r="39" fill="#fff8d2"/>
      <use href="#welcome-heart" transform="translate(480 241) scale(1.32)" fill="#ff5c68"/>
    </g>
    ${[359,601].map((x,i)=>`<g transform="translate(${x} 356)"><g class="arrive" style="animation-delay:${2.62+i*.21}s">
      <rect x="-37" y="-46" width="74" height="92" rx="13" fill="#ffb546" stroke="#fff8d7" stroke-width="10"/>
      <path d="M0 -43V43M-36 0H36" stroke="#fff9dd" stroke-width="8"/>
      <rect x="-49" y="46" width="98" height="13" rx="6" fill="#ce7156"/>
    </g></g>`).join('')}
    ${garden()}
    ${person(337,524,1.17,3.08,'#ffcfb1','#aa663c','#408adf','curls')}
    ${person(608,523,1.08,3.34,'#ffddc6','#c37b4f','#f36b79','bun')}
    ${person(433,548,.80,3.62,'#ffdac1','#f5bd41','#ffac29','quiff')}
    ${person(516,549,.69,3.88,'#ffdfc9','#ffda61','#18b5a3','curls')}
    <g transform="translate(698 534)">
      <g class="puppy">
        <ellipse rx="48" ry="8" fill="#133763" opacity=".3"/>
        <g class="bound">
          <path class="wag" d="M19 -17Q53 -20 55 -49" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round"/>
          <rect x="-25" y="-53" width="59" height="53" rx="21" fill="#e9edf5"/>
          <ellipse cx="23" cy="-21" rx="11" ry="14" fill="#20212b"/>
          <path d="M-12 -24V-5M7 -24V-5" stroke="white" stroke-width="15" stroke-linecap="round"/>
          <rect x="-25" y="-43" width="49" height="10" rx="5" fill="#f33c51"/>
          <circle cy="-31" r="5" fill="#ffca46"/>
          <path d="M-34 -72Q-36 -96 0 -96T34 -72L25 -51Q20 -39 0 -39T-25 -51Z" fill="white"/>
          <path d="M-33 -75Q-32 -93 -9 -94Q4 -69 -9 -60Q-28 -51 -33 -75" fill="#20212b"/>
          <path d="M-17 -93Q-33 -103 -46 -83L-37 -63Q-33 -57 -30 -68ZM17 -93Q33 -103 46 -83L37 -63Q33 -57 30 -68Z" fill="#13141c"/>
          <rect x="-6" y="-53" width="12" height="18" rx="6" fill="#ff7382"/>
          <ellipse cy="-53" rx="17" ry="10" fill="#eef1f6"/>
          <g fill="#11121c">
            <circle cx="-15" cy="-71" r="5" stroke="white" stroke-width="1.4"/>
            <circle cx="15" cy="-71" r="5"/>
            <path d="M-7 -60Q-7 -64 0 -64T7 -60Q0 -49 -7 -60"/>
          </g>
          <g fill="white"><circle cx="-16" cy="-73" r="1.8"/><circle cx="14" cy="-73" r="1.8"/></g>
        </g>
      </g>
    </g>
    ${toys()}
    ${[256,310,652,723,765,195,570,372].map((x,i)=>`<g transform="translate(${x} ${i<4?567:503})"><use href="#welcome-star" class="glint" style="animation-delay:-${i*.27}s"/></g>`).join('')}
    <path class="trail" d="M-90 514C230 680 1070 412 762 278S-50 429 276 467S846 340 1080 84" fill="none" stroke="#a2faff" stroke-width="12" stroke-linecap="round" pathLength="1"/>
  </svg>`;
}
