import {useBackDismiss} from './navigation';
import {birdSearchKey} from '../lib/bird-search.mjs';
import {t as tr,useLocale} from './locale';
import {useEffect,useImperativeHandle,useId,useRef,useState} from 'react';
type Option={value:string,label:string,search?:string};
export default function SearchableBirdSelect({openRef,label,fieldLabel,value,options,onChange,placeholder,disabled=false,searchable=true}:{openRef?:React.Ref<()=>void>,label:string,fieldLabel:string,value:string,options:Option[],onChange:(value:string)=>void,placeholder:string,disabled?:boolean,searchable?:boolean}){useLocale();
 const [open,setOpen]=useState(false),[query,setQuery]=useState(''),[active,setActive]=useState(-1);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),input=useRef<HTMLInputElement>(null),list=useRef<HTMLDivElement>(null),id=useId();
 const term=birdSearchKey(query);
 const filtered=options.filter(o=>!term||birdSearchKey(o.label+' '+(o.search||'')).includes(term));
 const current=options.find(o=>o.value===value),index=Math.min(active,Math.max(0,filtered.length-1));
 function close(focus=true){setOpen(false);if(focus)trigger.current?.focus();}
 useBackDismiss(open,close);
 function show(){if(disabled)return;setQuery('');setActive(-1);setOpen(true);}
 useImperativeHandle(openRef,()=>()=>{show();root.current?.scrollIntoView({block:'center'});});
 function pick(value:string){onChange(value);close();}
 useEffect(()=>{if(!open)return;if(searchable)input.current?.focus();else list.current?.focus();const outside=(e:Event)=>{if(!root.current?.contains(e.target as Node))close(false);};document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};},[open]);
 useEffect(()=>{list.current?.querySelector('[data-active="true"]')?.scrollIntoView({block:'nearest'});},[index,query]);
 useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
 function navigate(e:any){if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();setActive(filtered.length?(index<0?(e.key==='ArrowDown'?0:filtered.length-1):(index+(e.key==='ArrowDown'?1:-1)+filtered.length)%filtered.length):-1);}else if(e.key==='Enter'){e.preventDefault();if(filtered[index])pick(filtered[index].value);}}
 return <div className="bird-select" ref={root} onKeyDown={e=>{if(open&&e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}}}><span className="bird-select-label">{fieldLabel}</span><button type="button" ref={trigger} className="bird-select-trigger" disabled={disabled} aria-label={label+': '+(current?.label||placeholder)} aria-haspopup="dialog" aria-expanded={open} onClick={()=>open?close():show()} onKeyDown={e=>{if(e.key==='ArrowDown'){e.preventDefault();show();}}}><span>{current?.label||placeholder}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button>{open&&<div className="bird-select-menu" role="dialog" aria-label={label}>{searchable&&<input dir="auto" ref={input} type="search" role="combobox" aria-label={tr("Search ")+fieldLabel.toLowerCase()} aria-autocomplete="list" aria-expanded="true" aria-controls={id} aria-activedescendant={index>=0&&filtered.length?id+'-'+index:undefined} value={query} placeholder={tr("Search storks…")} autoComplete="off" onChange={e=>{setQuery(e.target.value);setActive(-1);}} onKeyDown={navigate}/>}<div ref={list} tabIndex={searchable?-1:0} onKeyDown={searchable?undefined:navigate} aria-activedescendant={index>=0&&filtered.length?id+'-'+index:undefined} id={id} role="listbox" aria-label={fieldLabel}>{filtered.map((o,i)=><button key={o.value} id={id+'-'+i} type="button" role="option" tabIndex={-1} aria-selected={value===o.value} data-active={index===i} onClick={()=>pick(o.value)}>{o.label}</button>)}</div>{!filtered.length&&<p role="status">{tr("No matching storks.")}</p>}{current&&<button type="button" className="bird-select-clear" onClick={()=>pick('')}>{tr("Clear selection")}</button>}</div>}</div>;
}
