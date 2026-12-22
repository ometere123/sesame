/** Runs before the first paint, with the page's nonce, so there is no flash of the wrong theme. */
export const THEME_SCRIPT = `(function(){var d=document.documentElement,m=matchMedia('(prefers-color-scheme: dark)');
function apply(){var s=null;try{s=localStorage.getItem('saesame.theme')}catch(e){}d.dataset.theme=s==='dark'||s==='light'?s:m.matches?'dark':'light'}
apply();m.addEventListener('change',apply)})()`;
