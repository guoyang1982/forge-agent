const toggle = document.querySelector('#lang');
const copy = document.querySelectorAll('[data-zh]');
for (const element of copy) element.dataset.en = element.textContent;
function setLanguage(zh) {
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  toggle.textContent = zh ? 'English' : '简体中文';
  for (const element of copy) element.textContent = zh ? element.dataset.zh : element.dataset.en;
  document.title = zh ? 'Forge Agent · 一个人，一家 AI 公司' : 'Forge Agent — Run your own AI company';
}
toggle.onclick = () => {
  const zh = document.documentElement.lang === 'en';
  setLanguage(zh);
  localStorage.setItem('language', zh ? 'zh' : 'en');
};
setLanguage((localStorage.getItem('language') || navigator.language).startsWith('zh'));
