// i18n
function i18n(key) {
    return chrome.i18n.getMessage(key);
}

// display title
function i18n_display_title(){
	document.getElementById("display-title").innerHTML = i18n('op_title');
}

// nav bar
function i18n_nav() {
	document.getElementById("nav-search-engine").innerHTML = i18n('op_nav_search_engine');
	document.getElementById("nav-quick-links").innerHTML = i18n('op_nav_quick_links');
	document.getElementById("nav-wallpaper").innerHTML = i18n('op_nav_wallpaper');
	document.getElementById("nav-about").innerHTML = i18n('op_nav_about');
}

// common btns
function i18n_op_common_btns() {
	// save
	var save_btns = document.getElementsByClassName('op-btn-save-this');
	for (var i=0; i<save_btns.length; i++) {
		save_btns[i].innerHTML = i18n('op_btn_save_this');
	}
	// reset default
	var reset_btns = document.getElementsByClassName('op-btn-reset-default');
	for (var i=0; i<reset_btns.length; i++) {
		reset_btns[i].innerHTML = i18n('op_btn_reset_default');
	}
}

// search engine tab
function i18n_search_engine_tab() {
	document.getElementById("search-prompt").innerHTML = i18n('op_search_prompt');
	document.getElementById("show-search-engine-checkbox-text").innerHTML = i18n('op_show_search_checkbox_prompt');
	
}

// quick link tab
function i18n_quick_link_tab() {
	//document.getElementById("quick-link-prompt").innerHTML = i18n('op_quick_link_prompt');
	document.getElementById("top-sites-prompt").innerHTML = i18n('op_top_sites_prompt');
	//document.getElementById("custom-bkmk-prompt").innerHTML = i18n('op_custom_bkmk_prompt');
	document.getElementById("close-top-sites-btn").innerHTML = i18n('op_close_top_sites_btn');
	document.getElementById("open-top-sites-btn").innerHTML = i18n('op_open_top_sites_btn');
}

function i18n_wallpaper_tab() {
	document.getElementById("uhd-wallpaper-prompt1").innerHTML = i18n('op_wallpaper_uhd_hint1');
	document.getElementById("uhd-wallpaper-prompt2").innerHTML = i18n('op_wallpaper_uhd_hint2');
	document.getElementById("use-uhd-wallpaper-checkbox-text").innerHTML = i18n('op_wallpaper_uhd_checkbox');
	document.getElementById("show-clock-checkbox-text").innerHTML = i18n('op_show_clock_checkbox');
	document.getElementById("show-quote-checkbox-text").innerHTML = i18n('op_show_quote_checkbox');
	document.getElementById('wallpaper-actions-heading').textContent = i18n('wallpaper_actions');
	document.getElementById('wallpaper-actions-apply-hint').textContent = i18n('op_wallpaper_actions_apply_immediately');
	document.getElementById('enable-image-download-label').textContent = i18n('wallpaper_download_image');
	document.getElementById('enable-desktop-wallpaper-label').textContent = i18n('op_wallpaper_desktop_enable');
	document.getElementById('desktop-wallpaper-install-hint').textContent = i18n('op_wallpaper_desktop_install_hint');
	document.getElementById('desktop-wallpaper-install').textContent = i18n('op_wallpaper_desktop_install');
	document.getElementById('desktop-wallpaper-release').textContent = i18n('op_wallpaper_desktop_release');
	document.getElementById('desktop-wallpaper-check-again').textContent = i18n('op_wallpaper_desktop_check_again');
	document.getElementById('desktop-wallpaper-cancel-check').textContent = i18n('op_wallpaper_desktop_cancel_check');
	document.getElementById('desktop-wallpaper-off-hint').textContent = i18n('op_wallpaper_desktop_off_hint');
	document.getElementById('desktop-wallpaper-source-hint').textContent = i18n('op_wallpaper_desktop_source_hint');
	document.getElementById('desktop-wallpaper-notifications-label').textContent = i18n('op_wallpaper_desktop_notifications');
	document.getElementById('desktop-wallpaper-notifications-hint').textContent = i18n('op_wallpaper_desktop_notifications_hint');
	document.getElementById('wallpaper-download-folder-label').textContent = i18n('op_wallpaper_download_folder_label');
	document.getElementById('wallpaper-download-folder').placeholder = i18n('op_wallpaper_download_folder_example');
	document.getElementById('wallpaper-download-folder-hint').textContent = i18n('op_wallpaper_download_folder_hint');
}

// about tab
function i18n_about_tab() {
	document.getElementById("about-prompt").innerHTML = i18n('op_about_prompt');
	document.getElementById("about-current-ver").innerHTML = i18n('op_about_current_ver');
	document.getElementById("check-update-btn").innerHTML = i18n('op_about_check_update');
	document.getElementById("send-feedback-btn").innerHTML = i18n('op_about_send_feedback');
}

// exec

function exec_i18n() {
	i18n_page_title();
	i18n_display_title();
	i18n_nav();
	i18n_op_common_btns();
	i18n_search_engine_tab();
	i18n_quick_link_tab();
	i18n_wallpaper_tab();
	i18n_about_tab();
}

exec_i18n();
