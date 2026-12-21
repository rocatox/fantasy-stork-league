import {Component,lazy,Suspense,type ComponentType,type ReactNode} from 'react';
import {t as tr,useLocale} from './locale';

class ViewError extends Component<{children:ReactNode}> {
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  render(){
    if(!this.state.failed)return this.props.children;
    // A new deployment can replace an old chunk URL. Retry with a fresh shell.
    return <div role="alert" data-load-error>
      {tr("Request failed")} <button onClick={()=>location.reload()}>{tr("Retry")}</button>
    </div>;
  }
}

export function deferredView<P extends object>(load:()=>Promise<{default:ComponentType<P>}>,loadingClass?:string){
  const View=lazy(load);
  return function Deferred(props:P){
    useLocale();
    return <ViewError>
      <Suspense fallback={<div className={loadingClass} role="status">{tr("Loading…")}</div>}>
        <View {...props}/>
      </Suspense>
    </ViewError>;
  };
}

export const DeferredMap=deferredView(()=>import('./MigrationMap'),'map map-loading');
