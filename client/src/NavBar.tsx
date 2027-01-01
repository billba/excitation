import { useDocFromId, useAppStateValue } from "./State";
import { useAsyncHelper, useDispatchHandler } from "./Hooks";
import {
  TriangleLeftFilled,
  TriangleRightFilled,
} from "@fluentui/react-icons";
import { LoadedState,  } from "./Types";
import { hasCitationContext, getCitationPassages, getDocumentId, getPageNumber } from "./StateUtils";

export const NavBar = () => {  
  const state = useAppStateValue() as LoadedState;
  const { ux, viewer } = state;
  const docFromId = useDocFromId();

  const { isError } = useAsyncHelper();
  const { dispatchUnlessError } = useDispatchHandler();
  
  const documentId = getDocumentId(ux);
  
  if (documentId === undefined) return (
    <div id="navbar">
      <div className="navbar-page">
      </div>
    </div>
  );

  const pageNumber = viewer.documentId === documentId
    ? viewer.activePage ?? getPageNumber(ux)!
    : getPageNumber(ux)!;

  const pages = viewer.documentId === documentId && viewer.pdfPageCount
    ? viewer.pdfPageCount
    : docFromId[documentId].pages;

  const passages = hasCitationContext(ux) ? getCitationPassages(state) : [];
  const enablePrev = !isError && pageNumber !== 1 || undefined;
  const enableNext = !isError && pageNumber !== pages || undefined;

  return (
    <div id="navbar" className="unselectable">
      <div className="navbar-page">
        <div className="navbar-prev">
          <TriangleLeftFilled
            className={`navbar-icon icon ${enablePrev ? "enabled" : "disabled"}`}
            onClick={enablePrev && dispatchUnlessError({ type: "prevPage" })}
          />
        </div>
        <div className="navbar-change-page">
          {pageNumber}&nbsp;/&nbsp;{pages}
        </div>
        <div className="navbar-next">
          <TriangleRightFilled
            className={`navbar-icon icon ${enableNext ? "enabled" : "disabled"}`}
            onClick={enableNext && dispatchUnlessError({ type: "nextPage" })}
          />
          {hasCitationContext(ux) && passages.length === 0 && (
            <span className="selected">Unable to locate citation</span>
          )}
        </div>
      </div>
    </div>
  );
};
