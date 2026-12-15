'use strict';

const { readJson } = require('../core/json');
const { validateProviderConfig } = require('../core/constants');

function normalizeStringArray(value, field) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`config.${field} must be an array`);
  }
  if (value.some(entry => typeof entry !== 'string')) {
    throw new Error(`config.${field} must contain only strings`);
  }
  if (value.some(entry => entry.trim() === '')) {
    throw new Error(`config.${field} must not contain empty or whitespace-only strings`);
  }
  if (value.some(entry => /[\r\n]/.test(entry))) {
    throw new Error(`config.${field} must not contain line breaks`);
  }
  return value;
}

function normalizeProjectConfig(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('config must be an object');
  }
  if (input.version !== 1) {
    throw new Error('config.version must be 1');
  }
  if (!input.name || typeof input.name !== 'string') {
    throw new Error('config.name is required');
  }
  if (input.preset !== undefined && typeof input.preset !== 'string') {
    throw new Error('config.preset must be a string');
  }

  const provider = input.provider || { name: 'local' };
  if (!provider.name || typeof provider.name !== 'string') {
    throw new Error('provider.name is required');
  }
  const validationErrors = validateProviderConfig(provider);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors.join('; '));
  }
  if (Object.prototype.hasOwnProperty.call(provider, 'templates')) {
    throw new Error('provider.templates is not supported; use ignorekit components instead');
  }

  return {
    version: 1,
    name: input.name,
    preset: input.preset,
    provider,
    components: normalizeStringArray(input.components, 'components'),
    exclude: normalizeStringArray(input.exclude, 'exclude'),
    custom: normalizeStringArray(input.custom, 'custom')
  };
}

function readProjectConfig(filePath) {
  let raw;
  try {
    raw = readJson(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(`Config not found: ${filePath}. Check the path or run 'ignorekit init' for a new project or 'ignorekit adopt' for an existing one.`, { cause: error });
  }
  try {
    return normalizeProjectConfig(raw);
  } catch (error) {
    throw new Error(`Invalid config ${filePath}: ${error.message}`, { cause: error });
  }
}

module.exports = { normalizeProjectConfig, readProjectConfig };
