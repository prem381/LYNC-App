const fs = require('fs');
const path = require('path');
const { app } = require('electron');

let configPath = null;

function getConfigPath() {
  if (!configPath) {
    const userData = app.getPath('userData');
    const newPath = path.join(userData, 'tsom-chat-config.json');
    const oldPath = path.join(userData, 'lan-chat-config.json');

    if (!fs.existsSync(newPath) && fs.existsSync(oldPath)) {
      try {
        fs.copyFileSync(oldPath, newPath);
      } catch (e) {
        console.warn('Store migration failed:', e);
      }
    }

    configPath = newPath;
  }
  return configPath;
}

const store = {
  get(key) {
    try {
      const raw = fs.readFileSync(getConfigPath(), 'utf8');
      const data = JSON.parse(raw);
      return key !== undefined ? data[key] : data;
    } catch {
      return key !== undefined ? undefined : {};
    }
  },
  set(key, value) {
    const data = this.get() || {};
    data[key] = value;
    try {
      fs.writeFileSync(getConfigPath(), JSON.stringify(data, null, 2), 'utf8');
    } catch (e) {
      console.error('Store write error:', e);
    }
  },
  delete(key) {
    const data = this.get() || {};
    delete data[key];
    fs.writeFileSync(getConfigPath(), JSON.stringify(data, null, 2), 'utf8');
  }
};

module.exports = store;
