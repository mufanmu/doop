package design.doop.android

import android.content.ClipData
import android.content.ClipboardManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.*
import org.json.JSONObject

private val specialists = listOf(
    "ux" to R.string.ux_lead,
    "copy" to R.string.copywriter,
    "brand" to R.string.brand_compliance,
    "a11y" to R.string.accessibility,
    "polish" to R.string.visual_polish
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun CanvasScreen(app:AppModel,model:CanvasModel) {
    val context=LocalContext.current;val dark=isSystemInDarkTheme();val scope=rememberCoroutineScope()
    var panel by remember {mutableStateOf<String?>(null)};var menu by remember {mutableStateOf(false)}
    var draft by rememberSaveable(model.id) {mutableStateOf("")};var assignment by rememberSaveable(model.id) {mutableStateOf<String?>(null)}
    var references by rememberSaveable(model.id) {mutableStateOf(listOf<String>())};var sending by remember {mutableStateOf(false)}
    var actionBusy by remember {mutableStateOf(false)};var deleting by remember {mutableStateOf<Pair<Frame,ElementSelection?>?>(null)}
    var inspector by remember {mutableStateOf<Frame?>(null)}
    var scoped by remember(model.selectedId,model.element?.selector) {mutableStateOf(true)}
    var modelMenu by remember {mutableStateOf(false)}
    val view=remember(model) {BlitzCanvasView(context)}
    DisposableEffect(view) {onDispose {view.dispose()}}
    BackHandler {if(panel!=null) panel=null else {app.closeBoard();app.action {app.reload()}}}
    LaunchedEffect(model.deleted) {if(model.deleted) {app.closeBoard();app.restore()}}
    fun runAction(block:suspend ()->Unit) {if(actionBusy) return;actionBusy=true;scope.launch {try {block()} catch(e:CancellationException) {throw e} catch(e:Exception) {model.error=e.message} finally {actionBusy=false}}}
    val selection=model.selected
    val promptLabel=stringResource(R.string.prompt)
    val contextLabel=stringResource(R.string.add_context)
    Scaffold(topBar={TopAppBar(title={Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)) {
        DoopLogo(24)
        Column {
        Text(model.board?.name ?: stringResource(R.string.opening_canvas),maxLines=1,overflow=TextOverflow.Ellipsis,fontSize=14.sp,fontWeight=FontWeight.Medium)
        Text(if(model.connected) stringResource(R.string.live_count,model.presences.size+1) else if(model.connecting) stringResource(R.string.connecting) else stringResource(R.string.offline),fontSize=11.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
    }}},navigationIcon={Tool(stringResource(R.string.back_to_library),DoopIcons.ArrowBack) {app.closeBoard();app.action {app.reload()}}},actions={
        Tool(stringResource(R.string.pages),DoopIcons.Layers) {panel="pages"}
        Box {Tool(stringResource(R.string.canvas_menu),DoopIcons.MoreVert) {menu=true};DropdownMenu(menu,{menu=false}) {
            listOf(R.string.frames to "frames",R.string.comments to "comments",R.string.agent_tasks to "tasks",R.string.people to "people").forEach { (title,key) -> DropdownMenuItem(text={Text(stringResource(title))},onClick={panel=key;menu=false}) }
            DropdownMenuItem(text={Text(stringResource(R.string.paste))},enabled=model.canEdit,onClick={menu=false;runAction {SelectionActions.paste(context,model)}})
            DropdownMenuItem(text={Text(stringResource(R.string.share_canvas_link))},onClick={menu=false;SelectionActions.shareText(context,SelectionActions.link(model,null,null))})
            DropdownMenuItem(text={Text(stringResource(R.string.open_in_browser))},onClick={menu=false;openBrowser(context,SelectionActions.link(model))})
        }}
    })}) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).imePadding()) {
            AndroidView(factory={view},update={it.sync(model,dark)},modifier=Modifier.fillMaxSize())
            if(model.board==null && model.connecting) CircularProgressIndicator(Modifier.align(Alignment.Center))
            if(model.board!=null && model.pageFrames.isEmpty()) Column(Modifier.align(Alignment.Center).padding(bottom=140.dp),horizontalAlignment=Alignment.CenterHorizontally) {
                Text(stringResource(R.string.open_canvas),fontFamily=Hanken,fontSize=32.sp)
                Text(stringResource(R.string.canvas_empty),fontSize=13.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
            }
            (model.connectionError ?: model.previewError)?.let { message -> Surface(Modifier.align(Alignment.TopCenter).padding(12.dp),shape=RoundedCornerShape(14.dp),color=MaterialTheme.colorScheme.errorContainer) {
                Row(Modifier.padding(12.dp),verticalAlignment=Alignment.CenterVertically) {Text(message,Modifier.weight(1f),fontSize=12.sp);if(!model.connecting) TextButton(onClick={if(model.connectionError!=null) {model.stop();model.start()} else view.retryPreviews()}) {Text(stringResource(R.string.retry))}}
            } }
            Surface(Modifier.align(Alignment.TopEnd).padding(top=if(model.connectionError==null && model.previewError==null) 12.dp else 80.dp,end=12.dp),shape=RoundedCornerShape(14.dp),shadowElevation=1.dp,border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant)) {
                Column {
                    if(model.canUndo) Tool(stringResource(R.string.undo),DoopIcons.Undo,model.canUndo) {model.action {model.undo()}}
                    Tool(stringResource(R.string.fit_canvas),DoopIcons.FitScreen) {view.fit(null)}
                    Tool(stringResource(R.string.add_frame),DoopIcons.Add,model.canEdit) {model.action {model.addFrame()}}
                    Tool(stringResource(R.string.frames),DoopIcons.ViewQuilt) {panel="frames"}
                }
            }
            Column(Modifier.align(Alignment.BottomCenter).widthIn(max=680.dp).fillMaxWidth().padding(12.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
                if(selection!=null) Surface(shape=RoundedCornerShape(14.dp),shadowElevation=1.dp,border=BorderStroke(1.dp,MaterialTheme.colorScheme.outlineVariant)) {
                    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.Center) {
                        Tool(stringResource(R.string.copy_selection),DoopIcons.ContentCopy,selection!=null && !actionBusy) {val f=selection!!;val e=model.element;runAction {SelectionActions.copy(context,f,e)}}
                        Tool(stringResource(R.string.paste),DoopIcons.ContentPaste,model.canEdit && !actionBusy) {runAction {SelectionActions.paste(context,model)}}
                        Tool(stringResource(R.string.duplicate_selection),DoopIcons.CopyAll,selection!=null && model.canEdit && !selection.locked && !actionBusy) {
                            val f=selection!!;val e=model.element
                            runAction {if(e==null) model.addFrame(f) else model.patchFrame(f,obj("html" to SelectionActions.edit(context,f,e,"duplicate")))}
                        }
                        Tool(stringResource(R.string.delete_selection),DoopIcons.DeleteOutline,selection!=null && model.canEdit && !selection.locked && !actionBusy) {deleting=selection!! to model.element}
                        Tool(stringResource(R.string.export_selection),DoopIcons.IosShare,selection!=null && !actionBusy) {panel="export"}
                        Tool(stringResource(R.string.frame_properties),DoopIcons.Tune,selection!=null) {inspector=selection}
                    }
                }
                Surface(shape=RoundedCornerShape(18.dp),shadowElevation=2.dp,border=BorderStroke(1.dp,MaterialTheme.colorScheme.outline)) {Column(Modifier.padding(horizontal=10.dp,vertical=8.dp),verticalArrangement=Arrangement.spacedBy(6.dp)) {
                    if(selection!=null && scoped) InputChip(selected=true,onClick={view.fit(selection)},label={Text(model.element?.label ?: selection.name,maxLines=1,overflow=TextOverflow.Ellipsis)},trailingIcon={IconButton(onClick={scoped=false},Modifier.size(28.dp)) {Icon(DoopIcons.Close,stringResource(R.string.whole_canvas_scope),Modifier.size(16.dp))}})
                    if(references.isNotEmpty() || assignment!=null) Row(Modifier.horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                        assignment?.let { a -> InputChip(selected=true,onClick={assignment=null},label={Text(specialists.find {it.first==a}?.second?.let { stringResource(it) } ?: a)},trailingIcon={Icon(DoopIcons.Close,stringResource(R.string.remove_agent),Modifier.size(16.dp))}) }
                        references.forEach { r -> InputChip(selected=true,onClick={references=references-r},label={Text(r.substringBefore(" (id:").removePrefix("- "),maxLines=1)},trailingIcon={Icon(DoopIcons.Close,stringResource(R.string.remove_reference),Modifier.size(16.dp))}) }
                    }
                    BasicTextField(draft,{draft=it},modifier=Modifier.fillMaxWidth().heightIn(min=40.dp,max=120.dp).padding(horizontal=8.dp,vertical=6.dp).semantics {contentDescription=promptLabel},
                        textStyle=MaterialTheme.typography.bodyMedium.copy(color=MaterialTheme.colorScheme.onSurface),cursorBrush=SolidColor(DoopBlue),maxLines=4,
                        decorationBox={inner ->Box {if(draft.isEmpty()) Text(stringResource(R.string.design_prompt),style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant);inner()}})
                    Row(Modifier.fillMaxWidth(),verticalAlignment=Alignment.CenterVertically) {
                        IconButton(onClick={panel="context"},modifier=Modifier.size(48.dp).semantics {contentDescription=contextLabel}) {Text("@",fontSize=20.sp)}
                        Tool(stringResource(R.string.comment),DoopIcons.ChatBubbleOutline) {panel="comments"}
                        Spacer(Modifier.weight(1f))
                        Box {
                            val account=AccountModelSelection.parse(model.modelAccount)
                            val options=account?.options ?: emptyList()
                            val label=if(account?.model==null) stringResource(R.string.auto) else account.label
                            TextButton(onClick={modelMenu=true}) {Text(label,maxLines=1,fontSize=12.sp);Icon(DoopIcons.ExpandMore,null,Modifier.size(16.dp))}
                            DropdownMenu(modelMenu,{modelMenu=false}) {
                                options.forEach { option -> DropdownMenuItem(text={Text(option.optString("name"))},onClick={modelMenu=false;model.action {model.chooseModel(account!!.kind,option.getString("id"))}}) }
                                DropdownMenuItem(text={Text(stringResource(R.string.connect_a_model))},onClick={modelMenu=false;openBrowser(context,model.client.server.origin+"/account")})
                            }
                        }
                        FilledIconButton(onClick={
                            sending=true;val prompt=draft;val refs=references;val agent=assignment;val useScope=scoped
                            scope.launch {try {model.queue(prompt,agent,refs,useScope);if(draft==prompt) draft="";references=emptyList();assignment=null} catch(e:Exception) {model.error=e.message} finally {sending=false}}
                        },colors=IconButtonDefaults.filledIconButtonColors(containerColor=DoopBlue,contentColor=androidx.compose.ui.graphics.Color.White),enabled=draft.isNotBlank() && model.connected && !sending) {if(sending) CircularProgressIndicator(Modifier.size(18.dp),strokeWidth=2.dp) else Icon(DoopIcons.ArrowUpward,stringResource(R.string.send_prompt),Modifier.size(20.dp))}
                    }
                } }
            }
        }
    }
    if(panel!=null) ModalBottomSheet(onDismissRequest={panel=null},sheetState=rememberModalBottomSheetState(skipPartiallyExpanded=true)) {
        Column(Modifier.fillMaxWidth().heightIn(max=650.dp).padding(horizontal=20.dp).navigationBarsPadding()) {
            Text(stringResource(when(panel) {"frames"->R.string.frames;"pages"->R.string.pages;"comments"->R.string.comments;"tasks"->R.string.agent_tasks;"people"->R.string.people_here;"context"->R.string.add_context;else->R.string.export_selection}),style=MaterialTheme.typography.headlineSmall,modifier=Modifier.padding(bottom=16.dp))
            when(panel) {
                "frames"->LazyColumn {items(model.pageFrames,key={it.id}) { f ->
                    ListItem(headlineContent={Text(f.name)},supportingContent={Text("${f.width.toInt()} × ${f.height.toInt()}"+(if(f.locked) " · "+stringResource(R.string.locked) else "")+(if(f.hidden) " · "+stringResource(R.string.hidden) else ""))},modifier=Modifier.clickable {model.select(f.id);view.fit(f);panel=null},
                        trailingContent={Tool(stringResource(R.string.properties_for,f.name),DoopIcons.Tune) {inspector=f;panel=null}})
                };item {TextButton(onClick={model.action {model.addFrame()};panel=null},enabled=model.canEdit) {Icon(DoopIcons.Add,null);Text(stringResource(R.string.add_frame))}}}
                "pages"->LazyColumn {items(model.pages,key={it.id}) { p -> ListItem(headlineContent={Text(p.name)},supportingContent={val count=model.board?.frames?.count { model.board!!.pageOf(it)==p.id } ?: 0; Text(pluralStringResource(R.plurals.frame_count,count,count))},trailingContent={if(model.activePage==p.id) Icon(DoopIcons.Check,null)},modifier=Modifier.clickable {model.selectPage(p.id);panel=null}) }}
                "comments"->CommentsPanel(model)
                "tasks"->LazyColumn {if(model.tasks.isEmpty()) item {Text(stringResource(R.string.no_agent_tasks),Modifier.padding(vertical=24.dp))};items(model.tasks.sortedByDescending {it.optLong("startedAt")},key={it.getString("id")}) { task ->
                    ListItem(headlineContent={Text(task.optString("agentName",stringResource(R.string.agent)))},supportingContent={Column {Text(task.optString("status"));task.string("failureReason")?.let {Text(it,color=MaterialTheme.colorScheme.error)};task.optJSONArray("pipeline")?.let {Text(stringResource(R.string.stage_of,task.optInt("stage")+1,it.length()),fontSize=12.sp)}}},leadingContent={Icon(DoopIcons.AutoAwesome,null)})
                }}
                "people"->LazyColumn {items(model.presences,key={it.getString("clientId")}) { p ->ListItem(headlineContent={Text(p.optString("name"))},supportingContent={Text(stringResource(if(p.optString("kind")=="agent") R.string.agent else R.string.collaborator))},leadingContent={Icon(if(p.optString("kind")=="agent") DoopIcons.AutoAwesome else DoopIcons.Person,null)})};item {Text(stringResource(R.string.current_user,app.user?.optString("name") ?: "Android"),Modifier.padding(16.dp))}}
                "context"->LazyColumn {
                    fun addReference(kind:String,id:String,name:String) {
                        val ref="- $kind: ${JSONObject.quote(name)} (id: ${JSONObject.quote(id)})"
                        references=(references+ref).distinct();draft=draft.replace(Regex("(^|\\s)@[^\\n]*$"),"$1");panel=null
                    }
                    item {Text(stringResource(R.string.agents),fontWeight=FontWeight.Bold)}
                    item {ListItem(headlineContent={Text(stringResource(R.string.automatic))},modifier=Modifier.clickable {assignment=null;panel=null})}
                    items(specialists) { (id,name) ->ListItem(headlineContent={Text(stringResource(name))},modifier=Modifier.clickable {assignment=id;panel=null})}
                    item {HorizontalDivider();Text(stringResource(R.string.people),fontWeight=FontWeight.Bold,modifier=Modifier.padding(top=12.dp))}
                    app.user?.let { u ->item {ListItem(headlineContent={Text(u.optString("name"))},modifier=Modifier.clickable {addReference("person",u.getString("id"),u.optString("name"))})} }
                    items(model.presences.filter {it.optString("kind")=="user"}.distinctBy {it.string("userId") ?: it.getString("clientId")}) { p ->ListItem(headlineContent={Text(p.optString("name"))},modifier=Modifier.clickable {addReference("person",p.string("userId") ?: "client:"+p.getString("clientId"),p.optString("name"))})}
                    item {HorizontalDivider();Text(stringResource(R.string.frames),fontWeight=FontWeight.Bold,modifier=Modifier.padding(top=12.dp))}
                    items(model.pageFrames,key={it.id}) { f ->ListItem(headlineContent={Text(f.name)},modifier=Modifier.clickable {addReference("frame",f.id,f.name)})}
                }
                "export"->selection?.let { f ->Column(Modifier.padding(bottom=24.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
                    val e=model.element
                    Text(e?.label ?: f.name)
                    Button(onClick={panel=null;runAction {SelectionActions.export(context,model,f,e,true)}},modifier=Modifier.fillMaxWidth()) {Text(stringResource(R.string.export_png))}
                    OutlinedButton(onClick={panel=null;runAction {SelectionActions.export(context,model,f,e,false)}},modifier=Modifier.fillMaxWidth()) {Text(stringResource(R.string.export_html))}
                    OutlinedButton(onClick={context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Doop link",SelectionActions.link(model,f,e)));panel=null},modifier=Modifier.fillMaxWidth()) {Text(stringResource(R.string.copy_selection_link))}
                    Text(stringResource(R.string.share_permissions_note),fontSize=12.sp,color=MaterialTheme.colorScheme.onSurfaceVariant)
                }}
            }
            Spacer(Modifier.height(24.dp))
        }
    }
    inspector?.let { frame ->FrameInspector(model,frame) {inspector=null} }
    deleting?.let { (f,e) ->ConfirmDialog(stringResource(R.string.delete_named,e?.label ?: f.name),stringResource(R.string.undo_delete_session),{deleting=null}) {
        if(e==null) model.deleteFrame(f) else model.patchFrame(f,obj("html" to SelectionActions.edit(context,f,e,"delete")))
        deleting=null
    } }
    model.error?.let {message ->AlertDialog(onDismissRequest={model.error=null},title={Text(stringResource(R.string.could_not_finish))},text={Text(message)},confirmButton={TextButton(onClick={model.error=null}) {Text(stringResource(R.string.ok))}})}
}

@Composable private fun CommentsPanel(model:CanvasModel) {
    var draft by rememberSaveable {mutableStateOf("")};var sending by remember {mutableStateOf(false)};val scope=rememberCoroutineScope()
    val frame=model.selected;val element=model.element
    Column {
        val target=if(frame==null) model.pages.find {it.id==model.activePage}?.name ?: stringResource(R.string.this_page) else element?.label ?: frame.name
        Text(stringResource(R.string.comment_on,target),fontSize=13.sp)
        OutlinedTextField(draft,{draft=it},label={Text(stringResource(R.string.write_a_comment))},modifier=Modifier.fillMaxWidth().padding(top=8.dp),maxLines=4)
        Button(onClick={val text=draft;sending=true;scope.launch {try {model.comment(text,frame,element);if(draft==text) draft=""} catch(e:Exception) {model.error=e.message} finally {sending=false}}},enabled=draft.isNotBlank() && !sending && model.connected) {Text(if(sending) stringResource(R.string.posting) else stringResource(R.string.post_comment))}
        val comments=model.pageComments.filter {it.string("resolvedAt")==null}
        LazyColumn(Modifier.heightIn(max=340.dp)) {
            if(comments.isEmpty()) item {Text(stringResource(R.string.no_comments),Modifier.padding(vertical=24.dp))}
            items(comments.sortedByDescending {it.optLong("at")},key={it.getString("id")}) {c ->ListItem(headlineContent={Text(c.optString("from"),fontWeight=FontWeight.Medium)},supportingContent={Text(c.optString("text"))},modifier=Modifier.clickable {c.string("frameId")?.let {model.select(it);model.viewportCommand++}})}
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun FrameInspector(model:CanvasModel,original:Frame,onDismiss:()->Unit) {
    var name by rememberSaveable(original.id) {mutableStateOf(original.name)};var width by rememberSaveable(original.id) {mutableStateOf(original.width.toInt().toString())}
    var height by rememberSaveable(original.id) {mutableStateOf(original.height.toInt().toString())};var html by remember(original.id) {mutableStateOf(original.html)}
    var busy by remember {mutableStateOf(false)};var error by remember {mutableStateOf<String?>(null)}
    val frameValidation=stringResource(R.string.frame_validation);val scope=rememberCoroutineScope()
    ModalBottomSheet(onDismissRequest={if(!busy) onDismiss()},sheetState=rememberModalBottomSheetState(skipPartiallyExpanded=true)) {
        Column(Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment=Alignment.CenterVertically) {Text(stringResource(R.string.frame_properties),style=MaterialTheme.typography.headlineSmall,modifier=Modifier.weight(1f));TextButton(onClick=onDismiss,enabled=!busy) {Text(stringResource(R.string.close))}}
            if(original.locked) {
                Text(stringResource(R.string.frame_locked))
                Button(onClick={model.action {model.patchFrame(original,obj("locked" to false));onDismiss()}},enabled=model.canEdit) {Text(stringResource(R.string.unlock_frame))}
            }
            OutlinedTextField(name,{name=it},label={Text(stringResource(R.string.name))},modifier=Modifier.fillMaxWidth(),enabled=!original.locked,singleLine=true)
            Row(horizontalArrangement=Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(width,{width=it},label={Text(stringResource(R.string.width))},modifier=Modifier.weight(1f),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),enabled=!original.locked,singleLine=true)
                OutlinedTextField(height,{height=it},label={Text(stringResource(R.string.height))},modifier=Modifier.weight(1f),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number),enabled=!original.locked,singleLine=true)
            }
            OutlinedTextField(html,{html=it},label={Text(stringResource(R.string.frame_html))},modifier=Modifier.fillMaxWidth().height(280.dp),textStyle=MaterialTheme.typography.bodySmall.copy(fontFamily=FontFamily.Monospace),enabled=!original.locked)
            error?.let {Text(it,color=MaterialTheme.colorScheme.error)}
            Button(onClick={busy=true;scope.launch {try {
                val w=width.toFloatOrNull();val h=height.toFloatOrNull()
                require(name.isNotBlank() && w!=null && h!=null && w.isFinite() && h.isFinite() && w in 1f..10000f && h in 1f..10000f) {frameValidation}
                val patch=JSONObject()
                if(name!=original.name) patch.put("name",name)
                if(w!=original.width) patch.put("width",w)
                if(h!=original.height) patch.put("height",h)
                if(html!=original.html) patch.put("html",html)
                if(patch.length()>0) model.patchFrame(original,patch)
                onDismiss()
            } catch(e:Exception) {error=e.message} finally {busy=false}}},enabled=model.canEdit && !original.locked && !busy,modifier=Modifier.fillMaxWidth()) {Text(if(busy) stringResource(R.string.saving) else stringResource(R.string.save_changes))}
            if(!original.locked) TextButton(onClick={model.action {model.patchFrame(original,obj("locked" to true));onDismiss()}},enabled=model.canEdit) {Text(stringResource(R.string.lock_frame))}
            Spacer(Modifier.height(16.dp))
        }
    }
}
