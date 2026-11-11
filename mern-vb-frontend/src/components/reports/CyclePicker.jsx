import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE_URL } from '../../lib/utils';
import Select from '../ui/Select';

export default function CyclePicker({ value, onChange, className = '' }) {
  const [cycles, setCycles] = useState([]);

  useEffect(() => {
    let cancelled = false;
    axios.get(`${API_BASE_URL}/reports/cycles`)
      .then(res => { if (!cancelled) setCycles(res.data?.availableCycles || []); })
      .catch(() => { if (!cancelled) setCycles([]); });
    return () => { cancelled = true; };
  }, []);

  return (
    <Select
      className={className}
      aria-label="Cycle"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="current">Current cycle</option>
      {cycles.map(c => (
        <option key={c.cycleNumber} value={String(c.cycleNumber)}>Cycle {c.cycleNumber}</option>
      ))}
    </Select>
  );
}
