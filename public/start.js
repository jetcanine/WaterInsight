import { mountSimulationHelp } from './simulation-help.js';
mountSimulationHelp();
try {
  await import('./dashboard.js');
} catch (err) {
  console.error('Could not load WaterInsight', err);
  document.getElementById('loadIssue').hidden = false;
}
