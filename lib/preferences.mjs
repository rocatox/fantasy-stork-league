export const defaults={appearance:'system',motion:'system',units:'mi',language:'auto'};
export function preferences(value){return {appearance:['light','dark','system'].includes(value?.appearance)?value.appearance:'system',motion:['system','reduce','full'].includes(value?.motion)?value.motion:'system',units:value?.units==='km'?'km':'mi',language:['en','es','de','fr','ar'].includes(value?.language)?value.language:'auto'};}
export function roundedDistance(miles,units){return Math.round(miles*(units==='km'?1.609344:1));}
export function distanceValue(miles,units,locale){return Number.isFinite(miles)?roundedDistance(miles,units).toLocaleString(locale):'—';}
