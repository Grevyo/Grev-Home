// @ts-check
// Everything Grev Home can open, for the tiles (views/home.js) and the side bar (side-panel.js).
import { api } from './api.js';
import { go } from './main.js';
import { defaultBrowser, openApp } from './apps.js';
import { openRecords } from './views/family.js';
import { organiserScreen } from './views/organiser.js';
import { editLockScreen } from './lock-scene.js';

/** @typedef {{ icon: string, name: string, about: string, open: () => void }} Feature */
/** @param {string} icon @param {string} name @param {string} about @param {() => void} open @returns {Feature} */
const feature = (icon, name, about, open) => ({ icon, name, about, open });

async function openBrowser() {
  const browser = await api.store().then(defaultBrowser).catch(() => null);
  if (browser) openApp(browser); else go('store');
}

/** @type {Record<string, Feature>} */
export const FEATURES = {
  search: feature('🔍', 'Search', 'Find anything in Grev Home', () => go('search', 'new')),
  today: feature('☀️', 'Today', 'The day at a glance', () => go('today')),
  news: feature('📰', 'Daily news', 'What’s new in the things you follow', () => go('news')),
  calendar: feature('📅', 'Calendar', 'Family calendar', () => go('calendar')),
  school: feature('📚', 'School', 'Homework, lunches and holidays', () => go('school')),
  'weather-page': feature('🌦️', 'Weather', 'Today and the week ahead', () => go('weather')),
  dinner: feature('🍲', 'Meals', 'Plan, find and cook meals', () => go('meals')),
  tomorrow: feature('🌙', 'Tomorrow’s dinner', 'Ideas from what’s in the house', () => go('meals', 'tomorrow')),
  lists: feature('🛒', 'Lists', 'Shopping and to-dos', () => organiserScreen('lists')),
  stock: feature('🥫', 'Home supplies', 'Food, toilet roll, nappies and more', () => go('stock')),
  timers: feature('⏲️', 'Timers', 'Cooking, teeth, screen time', () => go('kitchen')),
  videos: feature('▶️', 'YouTube Kitchen', 'Cooking videos, with timers', () => go('videos')),
  recipes: feature('📖', 'Recipes', 'Your family’s meals', () => go('meals', 'ours')),
  notes: feature('📝', 'Message board', 'Notes for the family', () => openRecords('note')),
  whiteboard: feature('🖍️', 'Whiteboard', 'Draw or write with a finger', () => go('whiteboard')),
  voice: feature('🎙️', 'Voice messages', 'Say something for someone', () => go('voice')),
  feelings: feature('😊', 'Feelings', 'How is everyone today?', () => go('feelings')),
  chores: feature('🧹', 'Chores', 'Who does what', () => organiserScreen('chores')),
  rewards: feature('🎁', 'Rewards', 'Rewards to give, and points to spend', () => openRecords('reward')),
  'week-ahead': feature('🗓️', 'Week ahead', 'The next seven days together', () => go('week')),
  wishes: feature('💝', 'Wishlists', 'Gift ideas for birthdays and Christmas', () => openRecords('wish')),
  week: feature('⏳', 'Countdowns', 'Days until something', () => openRecords('countdown')),
  routines: feature('🌅', 'Routines', 'Set up everyone’s mornings, bedtimes and more', () => go('routines')),
  money: feature('🐷', 'Pocket money', 'Pocket money and saving up', () => go('money')),
  votes: feature('🗳️', 'Family votes', "What's for tea? Film night?", () => go('votes')),
  reminders: feature('🔔', 'Reminders', 'A chime and a message at a time', () => openRecords('reminder')),
  alarms: feature('⏰', 'Alarms', 'Wake-up and school run', () => openRecords('alarm')),
  bags: feature('🎒', 'School bags', 'PE kit, library books, swimming', () => openRecords('bag')),
  contacts: feature('📇', 'Contacts', 'Doctor, school, family, trades', () => openRecords('contact')),
  medicines: feature('💊', 'Medicines', 'Doses and times, behind a PIN', () => openRecords('medication')),
  bins: feature('🗑️', 'Bin days', 'Which bins go out when', () => openRecords('bin')),
  emergency: feature('🚨', 'Emergency', 'Who to call, what to know', () => go('emergency')),
  parcels: feature('📦', 'Parcels', 'Deliveries on the way', () => openRecords('parcel')),
  plants: feature('🪴', 'Garden & plants', 'When to water them', () => openRecords('plant')),
  info: feature('📋', 'Household info', 'Stopcock, fuse box, how-tos', () => openRecords('info')),
  bills: feature('💷', 'Bills', 'Bills and subscriptions, behind a PIN', () => openRecords('bill')),
  hub: feature('🧰', 'Family hub', 'Every household record in one place', () => go('hub')),
  smarthome: feature('💡', 'Smart home', 'Lights, heating, plugs', () => go('smarthome')),
  dots: feature('🔵', 'GrevDots', 'Your Echo Dots: rooms, lights, buttons and voice', () => go('dots')),
  guests: feature('👋', 'Guests', 'Guest Wi-Fi and notes for the babysitter', () => go('guests')),
  'lock-screen': feature('🔒', 'Lock screen', 'Photos, calendar or smart home', editLockScreen),
  files: feature('🗂️', 'Files', 'For admins: USB sticks and files', () => go('files')),
  browser: feature('🌐', 'Internet', 'The browser', openBrowser),
  photos: feature('🖼️', 'Photos', 'Family photos and videos', () => go('photos')),
  tv: feature('📺', 'TV', 'Free live TV channels', () => go('tv')),
  radio: feature('📻', 'Radio', 'Internet radio stations', () => go('radio')),
  store: feature('🛍️', 'GrevStore', 'Add apps and games', () => go('store')),
};

/**
 * What is on a page or the side bar, in order: someone's own arrangement, plus anything added to Grev Home since.
 * @param {{ shown?: string[] | null, hidden?: string[] | null }} layout @param {string[]} standard
 */
export function arrange({ shown, hidden }, standard) {
  if (!shown) return standard.filter((id) => !(hidden || []).includes(id));
  return hidden ? [...shown, ...standard.filter((id) => !shown.includes(id) && !hidden.includes(id))] : shown;
}
