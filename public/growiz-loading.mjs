const labels = {
  workspace: 'Loading your workspace',
  tab: 'Loading this view',
  dialog: 'Loading details',
  thread: 'Loading messages',
  login: 'Signing in',
};

export function loadingMarkup(kind = 'tab') {
  const scope = Object.hasOwn(labels, kind) ? kind : 'tab';
  const tag = scope === 'login' ? 'span' : 'div';
  return `<${tag} class="growiz-loading growiz-loading--${scope}" role="status" aria-busy="true"><span class="growiz-loading-ui"><span class="growiz-g" aria-hidden="true"><span></span></span><span class="growiz-loading-sr">${labels[scope]}</span></span></${tag}>`;
}
