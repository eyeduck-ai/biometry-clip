// Group only for display. Filing still requires an explicit selection.
export function groupImports(entries){
  const groups=new Map();
  for(const entry of entries){
    // Missing IDs must never group unrelated reports, even for matching names.
    const key=entry.data.patient.patientId?.trim()||entry;
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(entry);
  }
  return [...groups.values()];
}

export function matchesPatient(patient,query){
  const term=query.trim().toLowerCase();
  return !term||[patient.patientId,patient.name].some(value=>value?.toLowerCase().includes(term));
}
