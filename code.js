console.log("Feasibility Checker v2.0 (Tree & Ignore) Started");

figma.showUI(__html__, { width: 400, height: 600 });

let skipScan = false; 

// 1. Initial Scan
if (figma.currentPage.selection.length > 0) {
  runScan();
} else {
  figma.ui.postMessage({ type: 'empty' });
}

// 2. Selection Listener
figma.on('selectionchange', () => {
  if (skipScan) {
    skipScan = false; 
    return;
  }
  runScan();
});

// 3. Main Scan Function
function runScan() {
  const selection = figma.currentPage.selection;
  if (selection.length === 0) {
    figma.ui.postMessage({ type: 'empty' });
    return;
  }

  const rootNode = selection[0];
  const report = [];
  
  // Start Recursion with an empty breadcrumb path
  // Path format: "ParentName"
  traverseLayer(rootNode, true, false, "", report);
  
  figma.ui.postMessage({ 
    type: 'report', 
    rootName: rootNode.name,
    issues: report 
  });
}

// 4. Recursive Traversal
function traverseLayer(node, parentVisible, isInsideIllustration, parentPath, report) {
  const isVisible = parentVisible && node.visible;
  
  // Update Path: "Grandparent > Parent"
  // We don't include the current node in the path passed TO children
  const currentPath = parentPath ? `${parentPath} › ${node.name}` : node.name;

  const currentIsIllustration = isInsideIllustration || isIllustration(node);

  // Run checks (Pass parentPath so we can report location)
  checkHygiene(node, isVisible, currentIsIllustration, parentPath, report);

  if (node.children) {
    node.children.forEach(child => {
      // Pass 'currentPath' as the parent path for the child
      traverseLayer(child, isVisible, currentIsIllustration, currentPath, report);
    });
  }
}

// HELPER: Detect keywords
function isIllustration(node) {
  const name = node.name.toLowerCase();
  // UPDATED KEYWORDS
  const keywords = ['illustration', 'illu', 'graphic', 'vector', 'asset', 'logo', 'img', 'image', 'icon', 'banner', 'imagery', 'header'];
  return keywords.some(k => name.includes(k));
}

function isCleanPixel(value) {
  return Math.abs(value - Math.round(value)) < 0.05; 
}

// 5. The Feasibility Logic
function checkHygiene(node, isVisible, isInsideIllustration, parentPath, report) {
  
  // 3. MARK AS IGNORED FEATURE
  // If user previously marked this layer to ignore, skip it.
  if (node.getPluginData('feasibility-ignore') === 'true') return;

  const issueBase = {
    id: node.id, 
    name: node.name, 
    path: parentPath || "Root", // 4. TREE STRUCTURE
    isHidden: !isVisible
  };

  // --- TAB 1: COLORS ---
  if (node.fills && Array.isArray(node.fills) && node.fills.length > 0) {
    const isContainer = node.type === 'FRAME' || node.type === 'GROUP' || node.type === 'COMPONENT' || node.type === 'INSTANCE';
    
    if (!(isInsideIllustration && isContainer)) {
        const hasNodeStyle = node.fillStyleId !== '' && node.fillStyleId !== undefined;
        let hasVariable = false;
        for (const fill of node.fills) {
          if (fill.visible && fill.type === 'SOLID') {
             if (fill.boundVariables && fill.boundVariables.color) hasVariable = true;
          }
        }
        if (!hasNodeStyle && !hasVariable && node.type !== 'TEXT') {
            const hasFillsVar = node.boundVariables && node.boundVariables['fills'];
            if (!hasFillsVar) {
                report.push(Object.assign({}, issueBase, { 
                    category: 'colors', severity: 'low',
                    issue: "Hardcoded Hex",
                    desc: "Color not linked to Variable or Style."
                }));
            }
        }
    }
  }

  // --- TAB 2: LAYOUT ---
  if (!isInsideIllustration) {
      if (node.type === "FRAME" && node.children.length > 1 && node.layoutMode === "NONE") {
         report.push(Object.assign({}, issueBase, { 
            category: 'layout', severity: 'medium',
            issue: "Missing Auto Layout",
            desc: "Absolute positioning used. Layout won't be responsive."
         }));
      }
      
      const ignoreTypes = ['VECTOR', 'BOOLEAN_OPERATION', 'GROUP', 'LINE', 'ELLIPSE', 'POLYGON', 'STAR', 'TEXT'];
      if (!ignoreTypes.includes(node.type)) {
          const wClean = isCleanPixel(node.width);
          const hClean = isCleanPixel(node.height);

          if (!wClean || !hClean) {
             report.push(Object.assign({}, issueBase, { 
                category: 'layout', severity: 'low',
                issue: "Decimal Size",
                desc: `Size is decimal (${node.width.toFixed(1)}x${node.height.toFixed(1)}). Round to integer.`
             }));
          }
      }
  }

  if ((node.type === "FRAME" || node.type === "GROUP") && node.children.length === 0) {
     if (!node.name.toLowerCase().includes('spacer')) {
         report.push(Object.assign({}, issueBase, { 
            category: 'layout', severity: 'low',
            issue: "Empty Container",
            desc: "Empty frame or group found. Remove to clean up."
         }));
     }
  }

  // --- TAB 3: USABILITY ---
  const isInteractive = /btn|button|cta|input/i.test(node.name); 
  
  if (isInteractive && !isInsideIllustration) {
      
      // 1. TOUCH TARGET FIX: Only check containers, ignore inner vectors
      const isContainer = node.type === 'FRAME' || node.type === 'GROUP' || node.type === 'COMPONENT' || node.type === 'INSTANCE';
      
      if (isContainer) {
          if (node.width < 44 || node.height < 44) {
            report.push(Object.assign({}, issueBase, { 
               category: 'usability', severity: 'high',
               issue: "Touch Target Small",
               desc: `Size is ${Math.round(node.width)}x${Math.round(node.height)}. Min 44dp required.`
            }));
          }
      }
  }

  const genericNames = /^Frame \d+|^Rectangle \d+|^Group \d+/;
  if (genericNames.test(node.name) && !isInsideIllustration) {
    report.push(Object.assign({}, issueBase, { 
       category: 'usability', severity: 'low',
       issue: "Generic Layer Name",
       desc: "Rename layer to something semantic."
    }));
  }
}

// 6. Handle UI Messages
figma.ui.onmessage = async (msg) => {
  if (msg.type === 'select-layer') {
    const node = await figma.getNodeByIdAsync(msg.id);
    if (node) {
      skipScan = true; 
      figma.currentPage.selection = [node];
      figma.viewport.scrollAndZoomIntoView([node]);
    } else {
      figma.notify("Layer not found");
    }
  }
  
  // NEW: HANDLE IGNORE ACTION
  if (msg.type === 'ignore-layer') {
    const node = await figma.getNodeByIdAsync(msg.id);
    if (node) {
       node.setPluginData('feasibility-ignore', 'true');
       figma.notify(`Ignored "${node.name}". Rescanning...`);
       // Trigger rescan manually
       runScan();
    }
  }
};