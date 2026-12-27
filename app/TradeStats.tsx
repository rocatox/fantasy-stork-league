import {createContext,useContext,useEffect} from 'react';
import {ScoutStats} from './ScoutProfiles';
import {t as tr} from './locale';

type Source={
 leagueId:string;
 request:(leagueId:string)=>void;
 rankings?:Record<string,unknown>;
 failed:boolean;
};

export const TradeRankings=createContext<Source|null>(null);

export function TradeStats({id}:{id:string}){
 const source=useContext(TradeRankings);
 const request=source?.request,leagueId=source?.leagueId;
 // A phone opening a league with no proposals needs no ranking request.
 useEffect(()=>{if(leagueId)request?.(leagueId);},[leagueId,request]);
 if(!source)return null;
 const rank=source.rankings?.[id];
 return <div className="trade-stats">
  {source.rankings&&!rank?<span className="scout-note">{tr("Unavailable")}</span>:
   <ScoutStats rank={rank} failed={source.failed}/>}
 </div>;
}
