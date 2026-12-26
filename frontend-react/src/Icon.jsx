import { ICONS } from '/js/dom.js';

export const Icon = ({ name }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;

// Product picture, or a quiet cup icon when there is no photo.
export const Thumb = ({ url, className }) => (
  <div className={className}>{url ? <img src={url} alt="" loading="lazy" /> : <Icon name="menu" />}</div>
);
