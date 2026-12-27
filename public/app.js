// Progressive extras only: every feature works without JavaScript.
document.addEventListener('submit', (e) => {
  const question = e.target.dataset.confirm;
  if (question && !confirm(question)) return e.preventDefault();
  // Prevent double posting; re-enabled when returning via the back button.
  if ('stay' in e.target.dataset) return;
  setTimeout(() => e.target.querySelectorAll('button').forEach((b) => (b.disabled = true)));
});
addEventListener('pageshow', () => document.querySelectorAll('button:disabled').forEach((b) => (b.disabled = false)));

document.querySelectorAll('.gallery .thumbs a').forEach((a, _, links) =>
  a.addEventListener('click', (e) => {
    e.preventDefault();
    const hero = document.getElementById('hero');
    hero.src = hero.parentElement.href = a.href;
    links.forEach((l) => l.toggleAttribute('aria-current', l === a));
  }),
);

const photos = document.getElementById('photos');
photos?.addEventListener('change', () => {
  const box = document.getElementById('previews');
  box.querySelectorAll('img').forEach((i) => URL.revokeObjectURL(i.src));
  photos.setCustomValidity(photos.files.length > photos.dataset.max ? `Choose up to ${photos.dataset.max} photos.` : '');
  photos.reportValidity();
  box.replaceChildren(
    ...[...photos.files].slice(0, photos.dataset.max).map((f) => {
      const img = new Image();
      img.src = URL.createObjectURL(f);
      img.alt = f.name;
      return img;
    }),
  );
});
